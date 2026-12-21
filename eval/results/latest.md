# QNX-Gate eval (set v1, real QNX sandbox 127.0.0.1:2223, 2026-12-21 05:05:01)

| Split | Condition | Cases | Pass rate | First-try pass | Avg attempts | Escalations |
|---|---|---|---|---|---|---|
| heldout | rules_off | 6 | 67% | 50% | 1.83 | 2 |
| heldout | rules_on | 6 | 67% | 67% | 1.67 | 2 |
| train | rules_off | 9 | 78% | 78% | 1.44 | 2 |
| train | rules_on | 9 | 78% | 67% | 1.67 | 2 |

Excluded (no real deadline miss at baseline): T03, T04, T09, H03, H06
Rules learned from the train split: 3

- [Factory Robot Collision Stop] Keeping a contender on safety core 0 (cpu_runmask 0x01) fails when it uses 95% CPU or more: pin it to another core (cpu_runmask 0x02 or 0x04) on the first try. (seen 1x)
- [Factory Robot Collision Stop] Moving a contender off core 0 was not enough at 95% CPU or more: also lower its CPU budget (aps_budget_pct) and priority. (seen 5x)
- [Smart Grid Substation Breaker] Moving a contender off core 0 was not enough at 95% CPU or more: also lower its CPU budget (aps_budget_pct) and priority. (seen 2x)
