"""Data-quality rules for community price reports.

UEX prices are player-submitted. Every price we show gets two labels so
nobody mistakes an old or odd report for a live quote:

* freshness: how long ago the price was last reported (date_modified)
* confidence: freshness combined with how far the latest report sits
  from the terminal's own rolling average (UEX uses a 15-day average and
  a 25% tolerance for commodities, so we use the same tolerance).
"""

HOUR = 3600
FRESH_MAX_AGE = 24 * HOUR      # reported within the last day
AGING_MAX_AGE = 72 * HOUR      # 1 to 3 days old; anything older is stale
AVG_TOLERANCE = 0.25           # same tolerance UEX applies to commodities
SYNC_STALE_AFTER = 2 * HOUR    # our own collector missed at least one hourly run

LEVELS = ('low', 'medium', 'high')


def freshness(modified, now):
    """Return 'fresh', 'aging', 'stale' or 'unknown' for a report timestamp."""
    if not modified or modified <= 0:
        return 'unknown'
    age = now - modified
    if age <= FRESH_MAX_AGE:
        return 'fresh'
    if age <= AGING_MAX_AGE:
        return 'aging'
    return 'stale'


def deviation(last, avg):
    """Relative distance between the last report and the rolling average.

    Returns None when either value is missing, so a missing average is not
    treated as a red flag on its own.
    """
    if not last or not avg or last <= 0 or avg <= 0:
        return None
    return abs(last - avg) / avg


def is_outlier(last, avg):
    d = deviation(last, avg)
    return d is not None and d > AVG_TOLERANCE


def confidence(fresh, outlier):
    """Combine freshness and the outlier check into low / medium / high."""
    if fresh in ('stale', 'unknown'):
        return 'low'
    if fresh == 'aging':
        return 'low' if outlier else 'medium'
    return 'medium' if outlier else 'high'


def annotate(row, now):
    """Add freshness, age, outlier flags and confidence to a price row (dict)."""
    fresh = freshness(row.get('modified'), now)
    buy_out = bool(row.get('buy')) and is_outlier(row.get('buy'), row.get('buy_avg'))
    sell_out = bool(row.get('sell')) and is_outlier(row.get('sell'), row.get('sell_avg'))
    row['age'] = now - row['modified'] if row.get('modified') else None
    row['freshness'] = fresh
    row['buy_outlier'] = buy_out
    row['sell_outlier'] = sell_out
    row['confidence'] = confidence(fresh, buy_out or sell_out)
    return row


def sync_health(last_success, now):
    """'ok' while our hourly collector keeps up, 'stale' if it has fallen behind."""
    if not last_success:
        return 'never'
    return 'ok' if now - last_success <= SYNC_STALE_AFTER else 'stale'
