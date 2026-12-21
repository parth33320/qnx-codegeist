"""Failure notes are stored as one rule per (profile, failure type), and the AI only sees the rules for its profile."""
import json

from host_dashboard.server.optimizer import _load_lessons, _load_rules, _record_failure, _rules_for


def test_repeated_failures_merge_into_one_rule(tmp_path):
    path = tmp_path / "rules.json"
    for load, lat in ((95.4, 23200), (87.3, 20215), (95.4, 21600)):
        _record_failure(path, "automotive", "0x01", load, lat, 16000)
    rules = _load_rules(path)
    assert len(rules) == 1
    assert rules[0]["id"] == "automotive:same_core"
    assert rules[0]["evidence_count"] == 3
    assert rules[0]["min_load_pct"] == 87.3
    assert "cpu_runmask 0x02" in rules[0]["rule"]


def test_failure_types_are_separate_rules(tmp_path):
    path = tmp_path / "rules.json"
    _record_failure(path, "automotive", "0x01", 95.4, 23200, 16000)
    _record_failure(path, "automotive", "0x02", 99.0, 17000, 16000)
    assert {r["failure_type"] for r in _load_rules(path)} == {"same_core", "isolated_but_slow"}


def test_only_matching_profile_rules_are_selected(tmp_path):
    path = tmp_path / "rules.json"
    _record_failure(path, "automotive", "0x01", 95.4, 23200, 16000)
    _record_failure(path, "medical", "0x01", 95.4, 6750, 5000)
    chosen = _rules_for(_load_rules(path), "medical")
    assert [r["profile"] for r in chosen] == ["medical"]


def test_old_one_line_notes_are_migrated(tmp_path):
    path = tmp_path / "rules.json"
    old = [
        "When contender CPU is 95.4% on 0x01, latency reached 21600us (> 16000us); stronger core isolation required.",
        "When contender CPU is 95.4% on 0x01, latency reached 23200us (> 16000us); stronger core isolation required.",
        "When contender CPU is 95.4% on 0x01, latency reached 6750us (> 5000us); stronger core isolation required.",
    ]
    path.write_text(json.dumps(old), encoding="utf-8")
    rules = {r["id"]: r for r in _load_rules(path)}
    assert set(rules) == {"automotive:same_core", "medical:same_core"}
    assert rules["automotive:same_core"]["evidence_count"] == 2
    assert all("(seen" in line for line in _load_lessons(path))
