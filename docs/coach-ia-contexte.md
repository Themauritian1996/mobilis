# Coach IA : contexte exact, verdicts de répétition, coach d'amplitude

## Principe
Chaque appel IA (coach en direct, coach précis, résumé de série, coach d'amplitude) reçoit des FAITS et rien d'autre :
fiche de l'exercice de la bibliothèque (nom fr/en, description clinique, points clés, critères de validité, précisions
`COACH_NOTES`), côté, série, et les DONNÉES RÉELLES par répétition (amplitude, durée, valide / partielle / rejetée + raison,
compensations). Le modèle doit répondre dans la langue de l'IA en 1–2 phrases, sans citer une répétition précise sans donnée
qui la justifie. Le texte renvoyé est ensuite contrôlé localement (`verifyCoachText`, `verifyRomText`) : autre exercice,
conseil interdit pour l'exercice, numéro de répétition absent des données, compte ou % / ° hors données, félicitation d'une
répétition refusée. Phrases fautives retirées ; rien de sûr → repli sur le résumé local.

Code : `src/domains/rehab/coach-context.ts` (pur), `src/domains/outcomes/rom-coach.ts` (pur), branchements
`src/ui/compat/{coach,live,rom-coach}.ts`.

## API « verdict de répétition » (à brancher sur le suivi)
Interface volontairement simple, indépendante du comptage :

```ts
type RepStatus = 'valid' | 'partial' | 'rejected';
interface RepVerdict { n: number; status: RepStatus; romPct?: number | null; durSec?: number | null;
                       reason?: string | null; faults?: readonly string[] }
```

- `LiveCoach.repVerdict(v)` (WebSocket Live) et `PreciseCoach.repVerdict(v)` (coach précis) reçoivent le verdict du compteur local.
- `LiveCoach.event('rep', info)` accepte aussi `status` | `rejected` | `full`, `reason`, `dur` (le verdict est alors déduit).
- `verdictFromRepRecord(rep)` convertit une `RepRecord` du suivi : statut explicite (`status`), sinon `rejected: true`, sinon
  `full === false` → partielle, sinon valide. Le suivi peut ajouter `status` / `rejected` / `reason` sans autre changement.
- Effets : verdict négatif → le coach ne félicite pas (consigne + CHECK + légende filtrée) ; s'il parle encore, sa parole est
  coupée et un nouveau CHECK part. Le coach précis ne dit plus d'encouragement tant que le dernier verdict n'est pas valide.
- Résumé de série : `setSummaryData` envoie toutes les répétitions avec `status` et `reason` (`perRep`).

## Coach d'amplitude (écran ROM)
Actif si clé IA (ou accès partagé) ET réglage « Coach IA en direct ». Départ (mesures locales), mouvement (le suivi local décide
quand : départ, trop rapide, n'avance pas, articulation peu visible ; l'IA formule), résultat (comparaison à la mesure
précédente, à la première et à la norme, calculée localement). Sans consentement image : texte seul, fondé sur les angles.
Voix : une seule file (`RomVoiceQueue` au-dessus de `Voicer`) ; une consigne locale coupe et périme la parole IA en attente.
