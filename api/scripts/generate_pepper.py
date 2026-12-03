"""Génère DEVICE_TOKEN_PEPPER (256 bits). À copier dans les secrets du Space, jamais dans le dépôt.

Usage : python scripts/generate_pepper.py
Le poivre n'est affiché qu'une fois, sur la sortie standard. Changer de poivre invalide le jeton de l'appareil.
"""

from __future__ import annotations

import secrets


def main() -> None:
    print(secrets.token_urlsafe(32))


if __name__ == "__main__":
    main()
