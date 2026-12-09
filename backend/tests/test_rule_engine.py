"""Unit tests for every scoring rule, edge cases, integer paise precision, clamping, and tiers."""

from app.services.rule_engine import (
    CustomerProfile,
    PriorTransactionRef,
    RuleSpec,
    TransactionInput,
    evaluate_transaction,
    tier_for_score,
)


def _customer(**overrides) -> CustomerProfile:
    base = dict(
        id=1,
        customer_code="CUST-1",
        name="Test Customer",
        home_city="Chennai",
        home_country="India",
        avg_txn_paise=500_000,  # ₹5,000.00
        typical_start_hour=8,
        typical_end_hour=22,
        known_devices=("DEV-1",),
        known_cities=("Chennai",),
        total_prior_flags=0,
        watchlist_status="NONE",
    )
    base.update(overrides)
    return CustomerProfile(**base)


def _txn(**overrides) -> TransactionInput:
    base = dict(
        txn_id=10,
        txn_ref="TXN-10",
        amount_paise=400_000,
        merchant_name="BigBasket",
        merchant_category="groceries",
        channel="UPI",
        device_id="DEV-1",
        ip_address="103.10.10.10",
        city="Chennai",
        country="India",
        txn_time="2026-12-09T12:00:00Z",
    )
    base.update(overrides)
    return TransactionInput(**base)


def test_amount_multiple_exact_boundary_and_disabled() -> None:
    rule = RuleSpec("AMOUNT_MULTIPLE", "Amount Multiple", 5.0, 30, {}, True)
    c = _customer(avg_txn_paise=333_333)
    # Exactly 5 * 333_333 = 1_666_665 paise -> triggers
    res_hit = evaluate_transaction(_txn(amount_paise=1_666_665), c, [], [rule])
    assert res_hit.risk_score == 30
    assert res_hit.risk_tier == "MEDIUM"
    # 1 paisa below threshold -> does not trigger
    res_miss = evaluate_transaction(_txn(amount_paise=1_666_664), c, [], [rule])
    assert res_miss.risk_score == 0
    # Disabled -> skipped
    disabled_rule = RuleSpec("AMOUNT_MULTIPLE", "Amount Multiple", 5.0, 30, {}, False)
    assert evaluate_transaction(_txn(amount_paise=1_666_665), c, [], [disabled_rule]).risk_score == 0


def test_velocity_burst_window_edges() -> None:
    rule = RuleSpec("VELOCITY_BURST", "Velocity Burst", 4.0, 25, {"window_minutes": 10}, True)
    c = _customer()
    t = _txn(txn_time="2026-12-09T12:10:00Z")
    priors_hit = [
        PriorTransactionRef(1, "2026-12-09T12:00:00Z", "groceries", 10_000),  # exactly 10m before
        PriorTransactionRef(2, "2026-12-09T12:05:00Z", "groceries", 10_000),
        PriorTransactionRef(3, "2026-12-09T12:09:00Z", "groceries", 10_000),
    ]
    assert evaluate_transaction(t, c, priors_hit, [rule]).risk_score == 25

    priors_miss = [
        PriorTransactionRef(1, "2026-12-09T11:59:59Z", "groceries", 10_000),  # outside window
        PriorTransactionRef(2, "2026-12-09T12:05:00Z", "groceries", 10_000),
        PriorTransactionRef(3, "2026-12-09T12:09:00Z", "groceries", 10_000),
    ]
    assert evaluate_transaction(t, c, priors_miss, [rule]).risk_score == 0


def test_off_hours_boundaries() -> None:
    rule = RuleSpec("OFF_HOURS", "Off Hours", None, 15, {"start_hour": 0, "end_hour": 5}, True)
    c = _customer()
    assert evaluate_transaction(_txn(txn_time="2026-12-09T00:00:00Z"), c, [], [rule]).risk_score == 15
    assert evaluate_transaction(_txn(txn_time="2026-12-09T04:59:59Z"), c, [], [rule]).risk_score == 15
    assert evaluate_transaction(_txn(txn_time="2026-12-09T05:00:00Z"), c, [], [rule]).risk_score == 0


def test_high_risk_category_new_device_location_jump() -> None:
    rules = [
        RuleSpec("HIGH_RISK_CATEGORY", "Risky Cat", None, 20, {"categories": ["crypto"]}, True),
        RuleSpec("NEW_DEVICE", "New Device", None, 15, {}, True),
        RuleSpec("LOCATION_JUMP", "Location Jump", None, 20, {}, True),
    ]
    res = evaluate_transaction(
        _txn(merchant_category="crypto", device_id="DEV-NEW", city="Dubai", country="UAE"),
        _customer(),
        [],
        rules,
    )
    assert res.risk_score == 55
    assert res.risk_tier == "MEDIUM"
    assert len(res.breakdown) == 3


def test_first_high_value_risky_and_category_mismatch() -> None:
    rules = [
        RuleSpec("FIRST_HIGH_VALUE_RISKY", "First Risky", 5_000_000.0, 25, {"categories": ["crypto"]}, True),
        RuleSpec("MERCHANT_CATEGORY_MISMATCH", "Cat Mismatch", None, 10, {}, True),
    ]
    c = _customer(avg_txn_paise=500_000)
    t = _txn(merchant_category="crypto", amount_paise=5_000_000, txn_time="2026-12-09T12:00:00Z")
    # No prior crypto -> both fire
    res1 = evaluate_transaction(t, c, [], rules)
    assert res1.risk_score == 35
    # With prior crypto -> neither fires
    priors = [PriorTransactionRef(1, "2026-12-08T12:00:00Z", "crypto", 100_000)]
    res2 = evaluate_transaction(t, c, priors, rules)
    assert res2.risk_score == 0


def test_watchlist_allowlist_and_clamping_and_tiers() -> None:
    rules = [
        RuleSpec("WATCHLIST_MATCH", "Watchlist", None, 40, {}, True),
        RuleSpec("ALLOWLIST_DISCOUNT", "Allowlist", None, -30, {}, True),
        RuleSpec("AMOUNT_MULTIPLE", "Amount", 2.0, 75, {}, True),
    ]
    # Clamped at 100
    wl_res = evaluate_transaction(
        _txn(amount_paise=2_000_000), _customer(watchlist_status="WATCHLIST"), [], rules
    )
    assert wl_res.risk_score == 100
    assert wl_res.risk_tier == "CRITICAL"

    # Clamped at 0 for allowlist discount alone
    al_res = evaluate_transaction(
        _txn(amount_paise=100_000), _customer(watchlist_status="ALLOWLIST"), [], rules
    )
    assert al_res.risk_score == 0
    assert al_res.risk_tier == "LOW"

    assert tier_for_score(0) == "LOW"
    assert tier_for_score(29) == "LOW"
    assert tier_for_score(30) == "MEDIUM"
    assert tier_for_score(59) == "MEDIUM"
    assert tier_for_score(60) == "HIGH"
    assert tier_for_score(79) == "HIGH"
    assert tier_for_score(80) == "CRITICAL"
    assert tier_for_score(100) == "CRITICAL"
