"""Streaming CSV export helpers with CSV/formula injection protection."""

import csv
import io
from collections.abc import Iterable, Iterator
from typing import Any

DANGEROUS_CSV_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def sanitize_csv_cell(value: Any) -> str:
    """Neutralize formula injection in spreadsheet applications by prefixing dangerous cells."""
    if value is None:
        return ""
    text = str(value)
    if text and text[0] in DANGEROUS_CSV_PREFIXES:
        return f"'{text}"
    return text


def iter_csv_rows(headers: list[str], rows: Iterable[list[Any]]) -> Iterator[str]:
    """Stream CSV lines safely, neutralizing formula characters in every cell."""
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow([sanitize_csv_cell(h) for h in headers])
    yield buffer.getvalue()
    buffer.seek(0)
    buffer.truncate(0)

    for row in rows:
        writer.writerow([sanitize_csv_cell(cell) for cell in row])
        yield buffer.getvalue()
        buffer.seek(0)
        buffer.truncate(0)
