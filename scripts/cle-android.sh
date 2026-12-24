#!/usr/bin/env bash
# À lancer UNE SEULE FOIS par le propriétaire, dans Git Bash (Windows), avec `gh` connecté au bon compte.
# Crée la clé de signature permanente de l'APK, en garde une copie sur ce PC et l'enregistre dans les secrets GitHub.
# Rien n'est affiché ni ajouté au dépôt.
set -euo pipefail
export MSYS_NO_PATHCONV=1
REPO="Themauritian1996/mobilis"
DIR="${1:-$HOME/Documents/mobilis-cle-android}"
command -v openssl >/dev/null || { echo "openssl introuvable : ouvre Git Bash."; exit 1; }
command -v gh >/dev/null || { echo "gh introuvable : installe GitHub CLI (https://cli.github.com)."; exit 1; }
gh auth status >/dev/null 2>&1 || { echo "Connecte-toi d'abord : gh auth login"; exit 1; }
if [ -e "$DIR/mobilis.p12" ]; then echo "Une clé existe déjà dans $DIR. Rien n'a été changé."; exit 1; fi
if gh secret list -R "$REPO" | grep -q '^ANDROID_KEYSTORE_BASE64'; then echo "Une clé est déjà enregistrée sur GitHub. Rien n'a été changé."; exit 1; fi
umask 077
mkdir -p "$DIR"
PASS="$(openssl rand -hex 24)"
openssl req -x509 -newkey rsa:2048 -sha256 -days 10950 -nodes -subj "/CN=Mobilis" -keyout "$DIR/key.pem" -out "$DIR/cert.pem" 2>/dev/null
PASS="$PASS" openssl pkcs12 -export -name mobilis -inkey "$DIR/key.pem" -in "$DIR/cert.pem" -out "$DIR/mobilis.p12" -passout env:PASS
rm -f "$DIR/key.pem" "$DIR/cert.pem"
printf 'Fichier : mobilis.p12\nAlias : mobilis\nMot de passe : %s\n' "$PASS" > "$DIR/mot-de-passe.txt"
openssl base64 -A -in "$DIR/mobilis.p12" | gh secret set ANDROID_KEYSTORE_BASE64 -R "$REPO"
printf '%s' "$PASS" | gh secret set ANDROID_KEYSTORE_PASSWORD -R "$REPO"
printf '%s' "$PASS" | gh secret set ANDROID_KEY_PASSWORD -R "$REPO"
printf 'mobilis' | gh secret set ANDROID_KEY_ALIAS -R "$REPO"
echo "Terminé. Copie le dossier « $DIR » dans un endroit sûr : sans cette clé, les mises à jour de l'app seront impossibles."
