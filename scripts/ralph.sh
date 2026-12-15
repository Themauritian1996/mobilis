#!/usr/bin/env bash
# Boucle Ralph : une tâche par tour, contexte frais.
# L'agent modifie les fichiers. C'est CE SCRIPT qui vérifie, coche la tâche et fait le commit.
# Usage : ralph.sh [--dry-run] [-n 3] [--track ui|logic|shared|all] [--rotate] [--allow-unverified] [--publier]
# --publier : à la fin, envoie la branche sur GitHub et ouvre une pull request. Ne fusionne jamais.
set -uo pipefail

# Windows : rend agy (Antigravity) et claude visibles même si le terminal (ex. Orca) a été ouvert avant leur installation.
if [ -n "${LOCALAPPDATA:-}" ] && command -v cygpath >/dev/null 2>&1; then
  PATH="$(cygpath -u "$LOCALAPPDATA")/agy/bin:$PATH"
  [ -n "${APPDATA:-}" ] && PATH="$PATH:$(cygpath -u "$APPDATA")/npm"
  export PATH
fi

MAX=3; DRY=0; TRACK=""; ROTATE=0; ALLOW_UNVERIFIED=0; PUBLIER=0
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY=1 ;;
    -n) MAX="${2:?nombre manquant après -n}"; shift ;;
    --track) TRACK="${2:?valeur manquante après --track}"; shift ;;
    --rotate) ROTATE=1 ;;
    --allow-unverified) ALLOW_UNVERIFIED=1 ;;
    --publier) PUBLIER=1 ;;
    [0-9]*) MAX="$1" ;;
    *) echo "Option inconnue : $1"; exit 64 ;;
  esac
  shift
done

die() { echo "ARRÊT : $*" >&2; exit 1; }
ROOT="$(git rev-parse --show-toplevel 2>/dev/null)" || die "ce dossier n'est pas un dépôt Git."
cd "$ROOT" || die "dossier inaccessible."
for f in prd.json PROGRESS.md RULES.md scripts/verify.sh; do [ -f "$f" ] || die "fichier manquant : $f"; done
command -v node >/dev/null 2>&1 || die "node introuvable."

for v in ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN GEMINI_API_KEY GOOGLE_API_KEY; do
  [ -z "${!v:-}" ] || die "la variable $v est définie (risque de facturation à l'usage). Retire-la."
done

BRANCH="$(git branch --show-current)"
if [ "$DRY" -eq 0 ]; then
  case "$BRANCH" in
    feat/*|fix/*|chore/*) ;;
    *) die "branche '$BRANCH' refusée. Utilise feat/..., fix/... ou chore/... (jamais main ni ta branche humaine)." ;;
  esac
  [ -z "$(git status --porcelain)" ] || die "il y a des changements non enregistrés. La boucle ne touche jamais à du travail en cours."
fi
if [ -z "$TRACK" ]; then
  case "$BRANCH" in
    feat/ui|feat/ui-*) TRACK=ui ;;
    feat/logic|feat/logic-*) TRACK=logic ;;
    *) TRACK=all ;;
  esac
fi
mkdir -p .ralph/logs
SKIP_AGENTS=""

# Affiche, une valeur par ligne : id, complexité, agent, modèle, secours, modèle de secours, titre
next_task() {
  TRACK="$TRACK" ROTATE="$ROTATE" SKIP_AGENTS="$SKIP_AGENTS" node -e '
    const prd = JSON.parse(require("fs").readFileSync("prd.json","utf8"));
    const tasks = prd.tasks || [];
    const done = new Set(tasks.filter(t => t.passes).map(t => String(t.id)));
    const open = tasks.filter(t => !t.passes && !t.blocked);
    const t = open.find(t =>
      (process.env.TRACK === "all" || (t.track || t.scope) === process.env.TRACK) &&
      (t.dependsOn || []).every(d => done.has(String(d))));
    if (!tasks.length) { console.log("EMPTY"); process.exit(0); }
    if (!t) { console.log(tasks.every(x => x.passes) ? "DONE" : "NONE"); process.exit(0); }
    const c = t.complexity || "medium";
    const rp = prd.routingPolicy || {};
    const p = rp[c];
    if (!p) { console.error("routingPolicy manquante pour : " + c); process.exit(1); }
    const norm = a => (a === "antigravity" ? "agy" : a || "");
    let a1 = norm(t.agent || p.primary), m1 = t.model !== undefined ? (t.model || "") : (p.model || "");
    let a2 = norm(t.fallback !== undefined ? t.fallback : (t.agent && norm(t.agent) === norm(p.fallback) ? p.primary : p.fallback));
    let m2 = t.fallbackModel !== undefined ? (t.fallbackModel || "") : (t.agent && norm(t.agent) === norm(p.fallback) ? (p.model || "") : (p.fallbackModel || ""));
    const skip = new Set((process.env.SKIP_AGENTS || "").split(",").map(norm).filter(Boolean));
    const rotateOn = !t.agent && (process.env.ROTATE === "1" || rp.parallelRotation === true);
    const shouldSwap = rotateOn && a2 && ((done.size + (process.env.TRACK === "logic" ? 1 : 0)) % 2 === 1);
    if ((shouldSwap || (skip.has(a1) && a2 && !skip.has(a2))) && !(shouldSwap && skip.has(a2))) {
      [a1, m1, a2, m2] = [a2, m2, a1, m1];
    }
    console.log([t.id, c, a1, m1, a2, m2, String(t.title).replace(/\s+/g," ")].join("\n"));
  '
}

# update_task <id> <ok|fail> <agent> <relais true|false> <note>
update_task() {
  node -e '
    const fs = require("fs");
    const [id, res, agent, relay, note] = process.argv.slice(1);
    const prd = JSON.parse(fs.readFileSync("prd.json","utf8"));
    const t = prd.tasks.find(t => String(t.id) === id);
    if (res === "ok") t.passes = true; else t.blocked = true;
    t.lastAgent = agent; t.relayUsed = relay === "true"; t.notes = note;
    fs.writeFileSync("prd.json", JSON.stringify(prd, null, 2) + "\n");
  ' "$@"
}

log_progress() { # id agent modèle relais statut note
  printf -- '- [%s] | Tâche #%s | Agent : %s (%s) | Relais : %s | Statut : %s | Branche : %s | %s\n' \
    "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" "$2" "${3:-défaut}" "$4" "$5" "$BRANCH" "$6" >> PROGRESS.md
}

run_agent() { # agent modèle consigne journal
  local agent="$1" model="$2" prompt="$3" log="$4"
  local args=()
  [ -n "$model" ] && args+=(--model "$model")
  case "$agent" in
    antigravity) agent="agy" ;;
  esac
  command -v "$agent" >/dev/null 2>&1 || { echo "$agent introuvable." | tee "$log"; return 127; }
  case "$agent" in
    claude) claude ${args[@]+"${args[@]}"} --permission-mode acceptEdits -p "$prompt" </dev/null 2>&1 | tee "$log" ;;
    # Pour agy, toutes les options doivent précéder -p.
    agy) agy ${args[@]+"${args[@]}"} --mode accept-edits --print-timeout 20m -p "$prompt" </dev/null 2>&1 | tee "$log" ;;
    # Gemini CLI (compte Google connecté avec « gemini » une première fois). Ne fonctionne que si ton abonnement y donne accès.
    gemini) timeout 20m gemini ${args[@]+"${args[@]}"} --approval-mode auto_edit -p "$prompt" </dev/null 2>&1 | tee "$log" ;;
    *) echo "Agent non pris en charge : $agent" | tee "$log"; return 64 ;;
  esac
}

# Fichiers que l'agent n'a pas le droit de modifier pendant la boucle, et fichiers sensibles.
forbidden_changes() {
  { git -c core.quotepath=false diff --name-only --no-renames HEAD
    git -c core.quotepath=false ls-files --others --exclude-standard
  } | grep -iE '^((PUBLIER|RALPH|NOUVEAU-PROJET)\.cmd|docs/(COLLABORATION|PILOTE|INGENIEUR)\.md|scripts/(publier|installer-kit|nouveau-projet)\.ps1|prd\.json|PROGRESS\.md|RULES\.md|CLAUDE\.md|AGENTS\.md|\.gitignore|\.gitattributes|scripts/(ralph|verify|verify-project)\.sh|\.github/|\.claude/|\.agents/)|(^|/)(\.env($|\.)|id_rsa|credentials[^/]*\.json)|\.(pem|key|p12|jks|keystore)$' \
    | grep -vi '\.env\.example$'
}

# Empreintes des fichiers sensibles ignorés par Git (invisibles pour la fonction ci-dessus).
ignored_secrets() {
  git -c core.quotepath=false ls-files --others --ignored --exclude-standard \
    | grep -vE '(^|/)node_modules/|^\.ralph/' \
    | grep -iE '(^|/)(\.env($|\.)|id_rsa|credentials[^/]*\.json)|\.(pem|key|p12|jks|keystore)$' \
    | while IFS= read -r f; do echo "$f $(git hash-object -- "$f")"; done
}

# Met le travail raté de côté sans rien détruire (récupérable avec : git stash list).
set_aside() {
  [ -z "$(git status --porcelain)" ] && return 0
  git stash push --include-untracked -m "ralph: $1" >/dev/null || die "impossible de mettre le travail de côté. Vérifie à la main."
  echo "Travail partiel conservé dans : git stash list"
}

# Envoie la branche et ouvre la pull request. Jamais de push forcé, jamais de fusion, jamais sur main.
publish_branch() {
  [ "$PUBLIER" -eq 1 ] && [ "$DRY" -eq 0 ] || return 0
  git remote get-url origin >/dev/null 2>&1 || { echo "PUBLICATION : aucun dépôt GitHub (origin). Rien n'a été envoyé."; return 0; }
  git fetch -q origin || { echo "PUBLICATION : GitHub injoignable. Les commits restent sur le PC."; return 0; }
  git rev-parse --verify -q origin/main >/dev/null || { echo "PUBLICATION : main n'existe pas sur GitHub. Rien n'a été envoyé."; return 0; }
  [ "$(git rev-list --count origin/main..HEAD)" -gt 0 ] || { echo "PUBLICATION : rien de nouveau à envoyer."; return 0; }
  # Tous les commits à envoyer sont contrôlés, y compris ceux faits à la main.
  local sensitive
  sensitive="$(git -c core.quotepath=false log --format= --name-only origin/main..HEAD \
    | grep -iE '(^|/)(\.env($|\.)|id_rsa|credentials[^/]*\.json)|\.(pem|key|p12|jks|keystore)$' \
    | grep -vi '\.env\.example$' | sort -u)"
  [ -z "$sensitive" ] || { echo "PUBLICATION REFUSÉE : fichiers sensibles dans les commits : $sensitive"; return 0; }
  git push -u origin "$BRANCH" || { echo "PUBLICATION : envoi refusé par GitHub. Rien n'a été forcé."; return 0; }
  command -v gh >/dev/null 2>&1 || { echo "PUBLICATION : branche envoyée. gh introuvable : ouvre la pull request sur GitHub."; return 0; }
  local url
  url="$(gh pr list --head "$BRANCH" --state open --json url --jq '.[0].url' 2>/dev/null)"
  if [ -n "$url" ]; then echo "Pull request mise à jour : $url"; return 0; fi
  {
    echo "Branche produite avec Ralph. **À relire avant fusion.** Aucune fusion automatique."
    echo; echo "## Commits"; git log --reverse --format='- %h %s' origin/main..HEAD
    echo; echo "## Journal (PROGRESS.md)"; git diff origin/main...HEAD -- PROGRESS.md | grep '^+- ' | cut -c2-
    echo; echo "Guide de reprise : docs/INGENIEUR.md"
  } > .ralph/pr.md
  gh pr create --base main --head "$BRANCH" --title "Ralph : $BRANCH" --body-file .ralph/pr.md \
    || echo "PUBLICATION : branche envoyée, mais la pull request n'a pas pu être créée."
}

echo "=== Ralph | branche : ${BRANCH:-?} | track : $TRACK | maximum : $MAX | rotate : $ROTATE ==="
for ((i=1; i<=MAX; i++)); do
  INFO="$(next_task)" || die "prd.json illisible ou incomplet."
  [ "$INFO" = "EMPTY" ] && { echo "Aucune tâche dans prd.json. Fais d'abord le plan avec prd-architect."; exit 0; }
  [ "$INFO" = "DONE" ] && { echo "Toutes les tâches sont terminées."; publish_branch; exit 0; }
  [ "$INFO" = "NONE" ] && { echo "Aucune tâche disponible pour ce track (dépendance ou tâche bloquée)."; publish_branch; exit 0; }
  { read -r ID; read -r CPLX; read -r A1; read -r M1; read -r A2; read -r M2; read -r TITLE; } <<< "${INFO//$'\r'/}"

  echo; echo "--- Tour $i/$MAX : tâche #$ID ($CPLX) $TITLE"
  echo "Agent : $A1 ${M1:-(modèle par défaut)} | Secours : ${A2:-aucun} ${M2:-}"
  [ "$DRY" -eq 1 ] && { echo "Mode essai : rien n'a été exécuté ni modifié."; exit 0; }

  PROMPT="Boucle Ralph, contexte frais. Lis RULES.md, la tâche id=$ID dans prd.json (critères, fichiers, contrats) et les dernières lignes de PROGRESS.md.
Réalise UNIQUEMENT la tâche id=$ID. Lis seulement les fichiers utiles.
Ne fais AUCUN commit. Ne modifie pas prd.json, PROGRESS.md, RULES.md, scripts/ralph.sh, scripts/verify.sh, .github/, .claude/ ni .agents/ : le script s'en occupe.
Si la tâche est impossible sans modifier ces éléments, un contrat ou installer une dépendance, explique pourquoi et ne modifie rien.
Ne supprime et n'affaiblis aucun test. Termine par un résumé de 5 lignes maximum."

  OK=0; RELAY=false; AGENT="$A1"; MODEL="$M1"; REASON=""
  for attempt in 1 2; do
    if [ "$attempt" -eq 2 ]; then
      [ -n "$A2" ] || break
      AGENT="$A2"; MODEL="$M2"; RELAY=true
      echo ">>> Relais vers $AGENT ($REASON)"
    fi
    HEAD_BEFORE="$(git rev-parse HEAD)"
    LOG=".ralph/logs/$(date +%Y%m%d-%H%M%S)-tache$ID-$AGENT-$attempt.log"
    SECRETS_BEFORE="$(ignored_secrets)"
    run_agent "$AGENT" "$MODEL" "$PROMPT" "$LOG"; CODE=$?
    [ "$(ignored_secrets)" = "$SECRETS_BEFORE" ] \
      || die "un fichier sensible (.env, clé) a été créé, modifié ou supprimé pendant le tour de $AGENT. Rien n'a été effacé : vérifie à la main."
    [ "$(git rev-parse HEAD)" = "$HEAD_BEFORE" ] && [ "$(git branch --show-current)" = "$BRANCH" ] \
      || die "l'agent a fait un commit ou changé de branche. Vérifie à la main."
    if [ "$CODE" -ne 0 ]; then
      REASON="$AGENT : code $CODE (quota, connexion ou erreur)"
      case ",$SKIP_AGENTS," in *,"$AGENT",*) ;; *) SKIP_AGENTS="${SKIP_AGENTS:+$SKIP_AGENTS,}$AGENT" ;; esac
    elif [ -z "$(git status --porcelain)" ]; then REASON="$AGENT : aucun changement produit"
    elif BAD="$(forbidden_changes)" && [ -n "$BAD" ]; then REASON="$AGENT : fichiers interdits modifiés : $(echo "$BAD" | tr '\n' ' ')"
    else
      bash scripts/verify.sh 2>&1 | tee -a "$LOG"; V=${PIPESTATUS[0]}
      BAD="$(forbidden_changes)"
      if [ -n "$BAD" ]; then REASON="fichiers interdits modifiés pendant la vérification : $(echo "$BAD" | tr '\n' ' ')"
      elif [ "$V" -eq 0 ]; then OK=1; NOTE="vérifications réussies"
      elif [ "$V" -eq 2 ] && [ "$ALLOW_UNVERIFIED" -eq 1 ]; then OK=1; NOTE="NON VÉRIFIÉE (acceptée avec --allow-unverified)"
      elif [ "$V" -eq 2 ]; then
        echo "Aucune vérification n'existe. Les changements restent sur le disque, NON validés, pour ta relecture."
        publish_branch
        exit 2
      else REASON="$AGENT : vérifications en échec"
      fi
    fi
    [ "$OK" -eq 1 ] && break
    echo "Échec : $REASON"
    set_aside "tâche $ID, $AGENT, essai $attempt"
  done

  if [ "$OK" -eq 1 ]; then
    update_task "$ID" ok "$AGENT" "$RELAY" "$NOTE" || die "mise à jour de prd.json impossible."
    log_progress "$ID" "$AGENT" "$MODEL" "$RELAY" OK "$NOTE : $TITLE"
    git add -A && git commit -q -m "ralph: tâche #$ID - $TITLE" || die "commit impossible."
    echo "Tâche #$ID terminée. Commit : $(git rev-parse --short HEAD)"
  else
    update_task "$ID" fail "$AGENT" "$RELAY" "$REASON" || die "mise à jour de prd.json impossible."
    log_progress "$ID" "$AGENT" "$MODEL" "$RELAY" ÉCHEC "$REASON"
    git add prd.json PROGRESS.md && git commit -q -m "ralph: échec tâche #$ID" || die "commit impossible."
    publish_branch
    die "tâche #$ID marquée \"blocked\". Corrige la cause, puis retire ce champ dans prd.json."
  fi
done
echo "Maximum de $MAX tours atteint."
publish_branch
