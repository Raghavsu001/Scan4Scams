"""CLI script to initialize and idempotently seed the SQLite database."""

from app.database import SessionLocal, init_db
from app.services.seeding import seed_all


def main() -> None:
    init_db()
    with SessionLocal() as db:
        result = seed_all(db)
    print("SentinelPay Risk Console seed complete.")
    print("Available seeded usernames (passwords loaded from backend/.env):", ", ".join(result["all_usernames"]))
    print("Summary:", result["summary"])


if __name__ == "__main__":
    main()
