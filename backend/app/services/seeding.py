"""Idempotent database seeding and reset for SentinelPay Risk Console."""

import random
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import (
    Case,
    Customer,
    Note,
    ReviewAction,
    Rule,
    RuleVersion,
    Tag,
    Transaction,
    User,
    utc_now_iso,
)
from app.security import hash_password, validate_password_policy
from app.services.audit import write_audit
from app.services.cases import attach_or_create_case
from app.services.rule_engine import score_transaction, to_rule_spec

DEFAULT_RULES: list[dict[str, Any]] = [
    {
        "rule_key": "AMOUNT_MULTIPLE",
        "name": "Amount Multiple Outlier",
        "description": "Triggers when transaction amount reaches or exceeds N times the customer's historical average spend.",
        "threshold_value": 5.0,
        "point_weight": 30,
        "params": {},
        "enabled": True,
    },
    {
        "rule_key": "VELOCITY_BURST",
        "name": "Rapid Velocity Burst",
        "description": "Triggers when a customer submits at least N transactions within the configured rolling minute window.",
        "threshold_value": 4.0,
        "point_weight": 25,
        "params": {"window_minutes": 10},
        "enabled": True,
    },
    {
        "rule_key": "OFF_HOURS",
        "name": "Off-Hours Activity",
        "description": "Triggers for transactions occurring during late-night / early-morning UTC hours [start_hour, end_hour).",
        "threshold_value": None,
        "point_weight": 15,
        "params": {"start_hour": 0, "end_hour": 5},
        "enabled": True,
    },
    {
        "rule_key": "HIGH_RISK_CATEGORY",
        "name": "High-Risk Merchant Category",
        "description": "Triggers when merchant category belongs to elevated fraud-risk categories.",
        "threshold_value": None,
        "point_weight": 20,
        "params": {"categories": ["crypto", "gambling", "wire_transfer", "gift_cards", "forex"]},
        "enabled": True,
    },
    {
        "rule_key": "NEW_DEVICE",
        "name": "Unrecognized Device",
        "description": "Triggers when the device fingerprint is not in the customer's known device registry.",
        "threshold_value": None,
        "point_weight": 15,
        "params": {},
        "enabled": True,
    },
    {
        "rule_key": "LOCATION_JUMP",
        "name": "Impossible / Unseen Location Jump",
        "description": "Triggers when transaction city is outside known cities or country differs from customer's home country.",
        "threshold_value": None,
        "point_weight": 20,
        "params": {},
        "enabled": True,
    },
    {
        "rule_key": "FIRST_HIGH_VALUE_RISKY",
        "name": "First High-Value Risky Purchase",
        "description": "Triggers on a customer's first transaction in a risky category above the paise threshold.",
        "threshold_value": 5_000_000.0,
        "point_weight": 25,
        "params": {"categories": ["crypto", "gambling", "wire_transfer", "gift_cards", "forex"]},
        "enabled": True,
    },
    {
        "rule_key": "MERCHANT_CATEGORY_MISMATCH",
        "name": "First-Time Category Above Average",
        "description": "Triggers when customer transacts in an unseen category for an amount above their historical average.",
        "threshold_value": None,
        "point_weight": 10,
        "params": {},
        "enabled": True,
    },
    {
        "rule_key": "WATCHLIST_MATCH",
        "name": "Internal Watchlist Match",
        "description": "Adds high risk weight when the customer is flagged on the internal watchlist.",
        "threshold_value": None,
        "point_weight": 40,
        "params": {},
        "enabled": True,
    },
    {
        "rule_key": "ALLOWLIST_DISCOUNT",
        "name": "Verified Allowlist Discount",
        "description": "Reduces risk score for pre-verified low-risk corporate or private banking customers.",
        "threshold_value": None,
        "point_weight": -30,
        "params": {},
        "enabled": True,
    },
]

INDIAN_CITIES = ["Chennai", "Mumbai", "Delhi", "Bengaluru", "Hyderabad", "Kolkata", "Pune"]

CUSTOMER_NAMES = [
    "Aarav Sharma", "Diya Krishnan", "Rohan Mehta", "Ananya Iyer", "Karthik Venkatesh",
    "Sneha Reddy", "Siddharth Joshi", "Meera Nair", "Arjun Malhotra", "Kavya Sundaram",
    "Vikramaditya Rao", "Pooja Deshpande", "Nikhil Chatterjee", "Ishita Banerjee", "Pranav Kulkarni",
    "Divya Menon", "Aditya Kapoor", "Ritu Agarwal", "Harishankar Pillai", "Nandini Bose",
    "Manish Tiwari", "Swati Patwardhan", "Gaurav Saxena", "Lakshmi Narayanan", "Suresh Babu",
    "Shruti Verma", "Deepak Choudhary", "Bhavana Shetty", "Rajeshwari Murthy", "Varun Khanna",
    "Tanvi Gokhale", "Ashwin Ramanathan", "Keerthi Rajagopal", "Abhishek Mishra", "Priyanka Sen",
    "Naveen Kumar", "Madhuri Hegde", "Kunal Bhargava", "Shalini Dutta", "Prakash Nambiar",
]

NORMAL_MERCHANTS = [
    ("BigBasket", "groceries"),
    ("Swiggy Instamart", "food_delivery"),
    ("Zomato Dining", "dining"),
    ("Apollo Pharmacy", "healthcare"),
    ("Reliance Retail", "retail"),
    ("Croma Electronics", "electronics"),
    ("IndiGo Airlines", "travel"),
    ("MakeMyTrip Hotels", "travel"),
    ("BESCOM Utility", "utilities"),
    ("Airtel Postpaid", "telecom"),
    ("BookMyShow", "entertainment"),
    ("Myntra Fashion", "apparel"),
    ("IndianOil Fuel", "fuel"),
    ("DMart Superstore", "groceries"),
]

RISKY_MERCHANTS = [
    ("CoinVault Exchange", "crypto"),
    ("GlobalFX Remit", "forex"),
    ("SwiftWire International", "wire_transfer"),
    ("LuckySpin Online", "gambling"),
    ("InstantGift Digital", "gift_cards"),
]

CHANNELS = ["UPI", "CARD", "NETBANKING", "ATM"]


def seed_users(db: Session) -> list[str]:
    """Idempotently seed default ADMIN, ANALYST, and VIEWER users using env passwords."""
    settings = get_settings()
    specs = [
        ("admin", "Vikram Deshmukh", "admin@sentinelpay.local", "ADMIN", settings.SEED_ADMIN_PASSWORD),
        ("analyst.priya", "Priya Nair", "priya.nair@sentinelpay.local", "ANALYST", settings.SEED_ANALYST_PASSWORD),
        ("analyst.rahul", "Rahul Kulkarni", "rahul.kulkarni@sentinelpay.local", "ANALYST", settings.SEED_ANALYST_PASSWORD),
        ("viewer.anita", "Anita Subramanian", "anita.subramanian@sentinelpay.local", "VIEWER", settings.SEED_VIEWER_PASSWORD),
    ]
    created: list[str] = []
    for username, full_name, email, role, raw_pw in specs:
        existing = db.scalar(select(User).where(User.username == username))
        if existing is not None:
            continue
        if not raw_pw:
            raise RuntimeError(
                f"Missing seed password environment variable for role {role}. "
                "Copy backend/.env.example to backend/.env and set SEED_*_PASSWORD."
            )
        validate_password_policy(raw_pw)
        user = User(
            username=username,
            full_name=full_name,
            email=email,
            role=role,
            password_hash=hash_password(raw_pw),
            is_active=True,
            created_at=utc_now_iso(),
        )
        db.add(user)
        created.append(username)
    db.flush()
    return created


def seed_rules(db: Session, admin_id: int | None) -> int:
    """Idempotently seed default scoring rules with version 1 history."""
    created_count = 0
    now = utc_now_iso()
    for spec in DEFAULT_RULES:
        existing = db.scalar(select(Rule).where(Rule.rule_key == spec["rule_key"]))
        if existing is not None:
            continue
        rule = Rule(
            rule_key=spec["rule_key"],
            name=spec["name"],
            description=spec["description"],
            threshold_value=spec["threshold_value"],
            point_weight=spec["point_weight"],
            params=spec["params"],
            enabled=spec["enabled"],
            version=1,
            updated_by=admin_id,
            updated_at=now,
            created_at=now,
        )
        db.add(rule)
        db.flush()
        db.add(
            RuleVersion(
                rule_id=rule.id,
                version=1,
                threshold_value=rule.threshold_value,
                point_weight=rule.point_weight,
                params=rule.params,
                enabled=rule.enabled,
                changed_by=admin_id,
                change_note="Initial default risk policy",
                created_at=now,
            )
        )
        created_count += 1
    db.flush()
    return created_count


def seed_customers(db: Session) -> list[Customer]:
    """Idempotently seed 40 realistic Indian customer profiles."""
    existing_count = db.scalar(select(func.count(Customer.id))) or 0
    if existing_count > 0:
        return list(db.scalars(select(Customer).order_by(Customer.id.asc())).all())

    rng = random.Random(20260401)
    customers: list[Customer] = []
    now = utc_now_iso()
    for idx, name in enumerate(CUSTOMER_NAMES, start=1):
        home_city = INDIAN_CITIES[(idx - 1) % len(INDIAN_CITIES)]
        secondary_city = INDIAN_CITIES[(idx + 2) % len(INDIAN_CITIES)]
        known_cities = [home_city] if idx % 3 == 0 else [home_city, secondary_city]
        known_devices = [f"DEV-{idx:03d}-A", f"DEV-{idx:03d}-B"]
        avg_rupees = rng.choice([1800, 2500, 3500, 4500, 6500, 8500, 12000, 18000, 24000])
        if idx in (4, 17, 29):
            wl = "WATCHLIST"
            prior_flags = rng.randint(2, 5)
        elif idx in (2, 12):
            wl = "ALLOWLIST"
            prior_flags = 0
        else:
            wl = "NONE"
            prior_flags = rng.choice([0, 0, 0, 1])

        c = Customer(
            customer_code=f"CUST-{1000 + idx}",
            name=name,
            home_city=home_city,
            home_country="India",
            avg_txn_paise=avg_rupees * 100,
            typical_start_hour=rng.choice([7, 8, 9]),
            typical_end_hour=rng.choice([21, 22, 23]),
            known_devices=known_devices,
            known_cities=known_cities,
            total_prior_flags=prior_flags,
            watchlist_status=wl,
            created_at=now,
        )
        db.add(c)
        customers.append(c)
    db.flush()
    return customers


def seed_transactions_and_cases(
    db: Session,
    customers: list[Customer],
    analysts: list[User],
    actor_id: int | None = None,
    request_id: str | None = None,
) -> dict[str, int]:
    """Seed 320 historical transactions + deliberate suspicious anomalies, score them, and create cases."""
    existing_txns = db.scalar(select(func.count(Transaction.id))) or 0
    if existing_txns > 0:
        return {"transactions_created": 0, "cases_created": 0}

    rng = random.Random(20260402)
    now_utc = datetime.now(UTC).replace(second=0, microsecond=0)
    db_rules = list(db.scalars(select(Rule).order_by(Rule.id.asc())).all())
    rule_specs = [to_rule_spec(r) for r in db_rules]

    raw_txns: list[tuple[datetime, dict[str, Any]]] = []

    # 1) 302 realistic baseline transactions spread across the last 30 days
    for i in range(302):
        cust = customers[i % len(customers)]
        days_ago = rng.uniform(0.1, 29.8)
        hour = rng.randint(cust.typical_start_hour, cust.typical_end_hour)
        minute = rng.randint(0, 59)
        dt = (now_utc - timedelta(days=days_ago)).replace(hour=hour, minute=minute, second=rng.randint(0, 59))
        merchant_name, merchant_cat = rng.choice(NORMAL_MERCHANTS)
        multiplier = rng.uniform(0.25, 2.1)
        amount_paise = max(10_000, int(round(cust.avg_txn_paise * multiplier / 100.0)) * 100)
        city = rng.choice(cust.known_cities)
        device = rng.choice(cust.known_devices)
        channel = rng.choices(CHANNELS, weights=[50, 30, 15, 5], k=1)[0]
        raw_txns.append(
            (
                dt,
                {
                    "customer_id": cust.id,
                    "amount_paise": amount_paise,
                    "merchant_name": merchant_name,
                    "merchant_category": merchant_cat,
                    "channel": channel,
                    "device_id": device,
                    "ip_address": f"103.{20 + (cust.id % 40)}.{rng.randint(1, 250)}.{rng.randint(2, 250)}",
                    "city": city,
                    "country": "India",
                    "txn_time": dt.strftime("%Y-%m-%dT%H:%M:%SZ"),
                },
            )
        )

    # 2) Deliberate velocity burst: 5 small UPI payments in 6 minutes for customer #5 (recent)
    burst_cust = customers[5]
    burst_base = now_utc - timedelta(hours=3, minutes=20)
    for b in range(5):
        b_dt = burst_base + timedelta(minutes=b + 1)
        raw_txns.append(
            (
                b_dt,
                {
                    "customer_id": burst_cust.id,
                    "amount_paise": (1200 + b * 150) * 100,
                    "merchant_name": "InstantGift Digital",
                    "merchant_category": "gift_cards",
                    "channel": "UPI",
                    "device_id": "DEV-NEW-BURST-99",
                    "ip_address": "185.220.101.44",
                    "city": "Jaipur",
                    "country": "India",
                    "txn_time": b_dt.strftime("%Y-%m-%dT%H:%M:%SZ"),
                },
            )
        )

    # 3) 13 deliberately high-risk / critical anomalies across last 10 days (several recent for active SLA)
    anomaly_specs = [
        (customers[3], 1, 2, 15, 7.5, "CoinVault Exchange", "crypto", "NETBANKING", "DEV-UNK-901", "Dubai", "UAE"),
        (customers[7], 0, 3, 10, 9.2, "SwiftWire International", "wire_transfer", "NETBANKING", "DEV-UNK-902", "Singapore", "Singapore"),
        (customers[10], 0, 1, 45, 6.8, "GlobalFX Remit", "forex", "CARD", "DEV-UNK-903", "Goa", "India"),
        (customers[16], 2, 2, 5, 8.4, "LuckySpin Online", "gambling", "CARD", "DEV-UNK-904", "London", "UK"),
        (customers[28], 1, 3, 50, 6.1, "CoinVault Exchange", "crypto", "UPI", "DEV-UNK-905", "Noida", "India"),
        (customers[14], 4, 1, 30, 11.0, "SwiftWire International", "wire_transfer", "NETBANKING", "DEV-UNK-906", "Surat", "India"),
        (customers[21], 5, 4, 12, 7.2, "InstantGift Digital", "gift_cards", "CARD", "DEV-UNK-907", "Kochi", "India"),
        (customers[25], 6, 2, 40, 8.0, "CoinVault Exchange", "crypto", "NETBANKING", "DEV-UNK-908", "Chandigarh", "India"),
        (customers[31], 8, 3, 18, 6.4, "GlobalFX Remit", "forex", "CARD", "DEV-UNK-909", "Lucknow", "India"),
        (customers[35], 3, 1, 55, 10.5, "SwiftWire International", "wire_transfer", "NETBANKING", "DEV-UNK-910", "Indore", "India"),
        (customers[8], 0, 2, 20, 6.5, "CoinVault Exchange", "crypto", "CARD", "DEV-UNK-911", "Nagpur", "India"),
        (customers[18], 7, 3, 35, 5.8, "LuckySpin Online", "gambling", "UPI", "DEV-UNK-912", "Bhopal", "India"),
        (customers[37], 9, 4, 5, 9.0, "GlobalFX Remit", "forex", "NETBANKING", "DEV-UNK-913", "Visakhapatnam", "India"),
    ]
    for cust, days_back, hr, mn, mult, merch, cat, chan, dev, city, country in anomaly_specs:
        if days_back == 0:
            a_dt = now_utc - timedelta(minutes=rng.randint(15, 160))
            # Force off-hours timestamp for some recent anomalies while keeping them recent enough
            if mult > 8.0:
                a_dt = (now_utc - timedelta(hours=rng.randint(2, 18))).replace(hour=hr, minute=mn)
        else:
            a_dt = (now_utc - timedelta(days=days_back)).replace(hour=hr, minute=mn, second=12)
        amt = max(5_500_000, int(round(cust.avg_txn_paise * mult / 100.0)) * 100)
        raw_txns.append(
            (
                a_dt,
                {
                    "customer_id": cust.id,
                    "amount_paise": amt,
                    "merchant_name": merch,
                    "merchant_category": cat,
                    "channel": chan,
                    "device_id": dev,
                    "ip_address": f"194.26.{rng.randint(10, 200)}.{rng.randint(2, 240)}",
                    "city": city,
                    "country": country,
                    "txn_time": a_dt.strftime("%Y-%m-%dT%H:%M:%SZ"),
                },
            )
        )

    # Sort chronologically so velocity / first-time category checks run in true event order
    raw_txns.sort(key=lambda pair: pair[0])

    txns_created = 0
    for idx, (_dt, payload) in enumerate(raw_txns, start=1):
        txn = Transaction(
            txn_ref=f"TXN-{20260000 + idx}",
            currency="INR",
            status="PENDING",
            created_at=payload["txn_time"],
            **payload,
        )
        db.add(txn)
        db.flush()
        score_transaction(
            db=db,
            txn=txn,
            actor_id=actor_id,
            request_id=request_id,
            write_audit_log=False,
            rules_cache=rule_specs,
        )
        attach_or_create_case(
            db=db,
            txn=txn,
            actor_id=actor_id,
            request_id=request_id,
            write_audit_log=False,
        )
        txns_created += 1

    # Resolve a realistic slice of older transactions so KPIs and history look populated
    if analysts:
        cutoff_recent = (now_utc - timedelta(days=2)).strftime("%Y-%m-%dT%H:%M:%SZ")
        older_txns = list(
            db.scalars(
                select(Transaction)
                .where(Transaction.txn_time < cutoff_recent)
                .order_by(Transaction.txn_time.asc())
            ).all()
        )
        for i, txn in enumerate(older_txns):
            analyst = analysts[i % len(analysts)]
            if txn.risk_tier == "LOW" and i % 3 != 0:
                txn.status = "APPROVED"
                db.add(
                    ReviewAction(
                        transaction_id=txn.id,
                        previous_status="PENDING",
                        new_status="APPROVED",
                        analyst_id=analyst.id,
                        note="Routine customer spend consistent with baseline profile.",
                        created_at=txn.txn_time,
                    )
                )
            elif txn.risk_tier in ("HIGH", "CRITICAL") and i % 2 == 0:
                txn.status = "FLAGGED"
                db.add(
                    ReviewAction(
                        transaction_id=txn.id,
                        previous_status="PENDING",
                        new_status="FLAGGED",
                        analyst_id=analyst.id,
                        note="Confirmed anomaly across multiple high-weight risk rules; escalated.",
                        created_at=txn.txn_time,
                    )
                )
                db.add(
                    Tag(
                        entity_type="TRANSACTION",
                        entity_id=txn.id,
                        tag="amount_outlier",
                        added_by=analyst.id,
                        created_at=txn.txn_time,
                    )
                )
                db.add(
                    Note(
                        entity_type="TRANSACTION",
                        entity_id=txn.id,
                        author_id=analyst.id,
                        body="Flagged after reviewing device fingerprint mismatch and risky merchant category.",
                        created_at=txn.txn_time,
                    )
                )
            elif txn.risk_tier == "MEDIUM" and i % 4 == 0:
                txn.status = "ON_HOLD"
                db.add(
                    ReviewAction(
                        transaction_id=txn.id,
                        previous_status="PENDING",
                        new_status="ON_HOLD",
                        analyst_id=analyst.id,
                        note="Placed on temporary hold pending customer callback verification.",
                        created_at=txn.txn_time,
                    )
                )

    db.flush()
    cases_count = db.scalar(select(func.count(Case.id))) or 0
    return {"transactions_created": txns_created, "cases_created": cases_count}


def seed_all(db: Session, actor_id: int | None = None, request_id: str | None = None) -> dict[str, Any]:
    """Idempotently seed users, rules, customers, transactions, and cases."""
    created_users = seed_users(db)
    admin_user = db.scalar(select(User).where(User.role == "ADMIN").order_by(User.id.asc()))
    analysts = list(db.scalars(select(User).where(User.role == "ANALYST").order_by(User.id.asc())).all())

    rules_created = seed_rules(db, admin_user.id if admin_user else None)
    customers = seed_customers(db)
    txn_stats = seed_transactions_and_cases(
        db=db,
        customers=customers,
        analysts=analysts,
        actor_id=actor_id or (admin_user.id if admin_user else None),
        request_id=request_id,
    )

    summary = {
        "users_created": len(created_users),
        "rules_created": rules_created,
        "customers_total": len(customers),
        "transactions_created": txn_stats["transactions_created"],
        "cases_total": txn_stats["cases_created"],
    }
    if any(v > 0 for k, v in summary.items() if k != "customers_total"):
        write_audit(
            db=db,
            actor_id=actor_id or (admin_user.id if admin_user else None),
            event_type="DATA_SEEDED",
            entity_type="SYSTEM",
            entity_id="seed",
            details=summary,
            request_id=request_id,
        )
    db.commit()
    return {
        "created_usernames": created_users,
        "all_usernames": [u.username for u in db.scalars(select(User).order_by(User.id.asc())).all()],
        "summary": summary,
    }


def reset_and_reseed(db: Session, actor_id: int, request_id: str | None = None) -> dict[str, int]:
    """Wipe business data while preserving users & active admin session, then reseed."""
    db.execute(delete(Note))
    db.execute(delete(Tag))
    db.execute(delete(ReviewAction))
    db.execute(delete(Transaction))
    db.execute(delete(Case))
    db.execute(delete(RuleVersion))
    db.execute(delete(Rule))
    db.execute(delete(Customer))
    db.flush()

    rules_created = seed_rules(db, actor_id)
    customers = seed_customers(db)
    analysts = list(db.scalars(select(User).where(User.role == "ANALYST").order_by(User.id.asc())).all())
    txn_stats = seed_transactions_and_cases(
        db=db,
        customers=customers,
        analysts=analysts,
        actor_id=actor_id,
        request_id=request_id,
    )
    summary = {
        "rules_created": rules_created,
        "customers_created": len(customers),
        "transactions_created": txn_stats["transactions_created"],
        "cases_created": txn_stats["cases_created"],
    }
    write_audit(
        db=db,
        actor_id=actor_id,
        event_type="DATA_RESET",
        entity_type="SYSTEM",
        entity_id="reset",
        details=summary,
        request_id=request_id,
    )
    db.commit()
    return summary
