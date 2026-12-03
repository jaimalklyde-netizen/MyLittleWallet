"""Point d'entrée pour le serveur : uvicorn app.asgi:app (Dockerfile du Space).

Séparé de main.py pour que les tests importent create_app sans créer de base ni lire l'environnement.
"""

from .main import create_app

app = create_app()
