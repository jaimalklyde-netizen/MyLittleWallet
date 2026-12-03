# Serveur MyLittleWallet pour un Hugging Face Space (SDK Docker). Port 7860 imposé par Hugging Face.
FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /srv/api

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY app ./app
COPY config ./config

# Aucun secret dans l'image : les variables viennent des paramètres du Space.
# Le disque du Space est temporaire : DATABASE_URL doit pointer vers PostgreSQL externe.
EXPOSE 7860
CMD ["uvicorn", "app.asgi:app", "--host", "0.0.0.0", "--port", "7860"]
