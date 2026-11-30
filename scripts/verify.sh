#!/usr/bin/env bash
# Codes : 0 = réussi, 1 = échec, 2 = aucune vérification disponible.
# Projet non-Node (Python, Android, etc.) : créer scripts/verify-project.sh.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1
if [ -f scripts/verify-project.sh ]; then bash scripts/verify-project.sh; exit $?; fi
[ -f package.json ] || { echo "VÉRIFICATION : aucune (pas de package.json ni de verify-project.sh)."; exit 2; }
node -e 'JSON.parse(require("fs").readFileSync("package.json","utf8"))' || { echo "VÉRIFICATION : package.json invalide."; exit 1; }
RAN=0
for s in lint typecheck build test; do
  if node -e 'const p=require("./package.json");const c=(p.scripts||{})[process.argv[1]];process.exit(c&&!c.includes("no test specified")?0:1)' "$s"; then
    echo "VÉRIFICATION : npm run $s"
    CI=true npm run "$s" </dev/null || exit 1
    RAN=1
  fi
done
[ "$RAN" -eq 1 ] || { echo "VÉRIFICATION : aucun script lint, typecheck, build ou test."; exit 2; }
