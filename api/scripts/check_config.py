"""Indique quelles variables de configuration manquent. N'affiche jamais une valeur.

Usage : python scripts/check_config.py   (depuis le dossier api/, avec le fichier .env chargé dans l'environnement)
"""

from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.config import AI_KEY_VARS, REQUIRED_FOR_FULL_MODE  # noqa: E402

OPTIONAL = ("HF_TOKEN", "HF_SPACE_ID", "GITHUB_REPO", "GITHUB_PAGES_URL", "GOOGLE_SHEET_ID", "GOOGLE_SERVICE_ACCOUNT_JSON")


def _state(name: str) -> str:
    return "présent" if os.environ.get(name, "").strip() else "absent"


def main() -> int:
    print("Configuration serveur (valeurs jamais affichées)")
    print("\nObligatoire pour le mode complet :")
    for name in REQUIRED_FOR_FULL_MODE:
        print(f"  {name}: {_state(name)}")
    print("\nFournisseurs d'IA (absent = fournisseur désactivé) :")
    for provider, name in AI_KEY_VARS.items():
        print(f"  {name} ({provider}): {_state(name)}")
    print("\nFacultatif, selon le déploiement :")
    for name in OPTIONAL:
        print(f"  {name}: {_state(name)}")
    missing = [name for name in REQUIRED_FOR_FULL_MODE if not os.environ.get(name, "").strip()]
    if missing:
        print(f"\n{len(missing)} variable(s) obligatoire(s) manquante(s). L'application fonctionne en mode dégradé.")
    else:
        print("\nToutes les variables obligatoires sont renseignées.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
