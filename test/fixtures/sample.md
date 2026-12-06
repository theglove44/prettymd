---
title: Migrating the billing service
author: Assistant
date: 2026-12-04
tags: [billing, migration]
---

# Migrating the billing service

A practical plan for moving billing off the old monolith, written so anyone on the team can follow it. It covers **what changes**, *why*, and the order to do it in.

> [!NOTE]
> This plan assumes the new Postgres cluster is already provisioned.

## Summary

| Phase | What happens | Risk | Owner |
|---|---|---|---|
| 1 | Dual-write invoices to old and new stores | Low | Platform |
| 2 | Backfill historical data (≈ 4.2M rows) | Medium | Data |
| 3 | Switch reads to the new service | High | Billing |
| 4 | Remove the old code paths | Low | Billing |

## Step-by-step

1. Turn on dual writes behind the `billing.dual_write` flag.
2. Run the backfill job overnight.
   - Watch the `rows_copied` metric.
   - Pause if error rate goes above 0.5%.
3. Compare totals with the reconciliation script.

### The backfill job

```python
from datetime import date

def backfill(start: date, end: date, batch: int = 5_000) -> int:
    """Copy invoices between two dates. Returns rows copied."""
    copied = 0
    for chunk in invoices.between(start, end).chunks(batch):
        new_store.bulk_insert(chunk)  # idempotent upsert
        copied += len(chunk)
    return copied
```

```bash
./scripts/reconcile --from 2019-01-01 --to today --fail-on-diff
```

> [!WARNING]
> Don't switch reads until reconciliation has passed **two nights in a row**.

## Checklist

- [x] Provision database
- [x] Write migration plan
- [ ] Run backfill
- [ ] Switch reads

## How the pieces connect

```mermaid
flowchart LR
  A[Checkout] --> B(Billing API)
  B --> C[(Old DB)]
  B --> D[(New DB)]
  D --> E[Reports]
```

## Open questions

> Should we keep the old tables read-only for a quarter, or archive them straight away?

Some inline `code`, a [link to the docs](https://example.com), and a footnote-style aside. See [the appendix](#appendix) for more.

---

## Appendix

Further reading lives in [another note](other.md).
