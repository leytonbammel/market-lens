import os
from celery import Celery
from celery.schedules import crontab
from kombu import Exchange, Queue

REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")

celery_app = Celery(
    "marketlens",
    broker=REDIS_URL,
    backend=REDIS_URL,
    include=["workers.tasks"],
)

celery_app.conf.update(
    task_serializer="json",
    accept_content=["json"],
    result_serializer="json",
    timezone="UTC",
    enable_utc=True,
    task_track_started=True,
    # FRED has its own queue, so its series do not wait behind Yahoo downloads, whose
    # worker's --concurrency is the limit on parallel Yahoo requests. Both queues are
    # declared here so that a worker started without -Q serves both.
    task_queues=[
        Queue("celery", Exchange("celery"), routing_key="celery"),
        Queue("fred", Exchange("fred"), routing_key="fred"),
    ],
    task_default_queue="celery",
    task_routes={"ingest_fred": {"queue": "fred"}},
    redis_socket_timeout=5,
    redis_socket_connect_timeout=5,
    broker_transport_options={"visibility_timeout": 86400},
    beat_schedule={
        "daily-refresh-stored-tickers": {
            "task": "refresh_all_tickers",
            "schedule": crontab(hour=6, minute=0),
        },
    },
)
