"""Downloads a year of hourly California power prices and solar and wind output, and writes caiso.json.

    python3 energy/fetch_caiso.py 2025-11-01 > energy/caiso.json

Uses only the standard library. The source is CAISO OASIS, which is public and limits how fast you can ask, so this
waits between requests. Expect about five minutes.
"""
import csv
import io
import json
import sys
import time
import urllib.request
import zipfile
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

URL = "https://oasis.caiso.com/oasisapi/SingleZip?resultformat=6&"
PRICES = "queryname=PRC_LMP&version=12&market_run_id=DAM&node=TH_SP15_GEN-APND,TH_NP15_GEN-APND"
OUTPUT = "queryname=SLD_REN_FCST&version=1&market_run_id=ACTUAL"
HOURS = 8760
NAMES = {("Solar", "SP15"): "solarSP15", ("Wind", "SP15"): "windSP15", ("Wind", "NP15"): "windNP15"}


def readings(text):
    """Yields (series name, start time, value) for each row we keep."""
    for row in csv.DictReader(io.StringIO(text)):
        start = datetime.fromisoformat(row["INTERVALSTARTTIME_GMT"].replace("-00:00", "+00:00"))
        if "LMP_TYPE" in row:
            if row["LMP_TYPE"] == "LMP":  # the full price, not its separate parts
                yield "price" + row["NODE"][3:7], start, round(float(row["MW"]) * 100)
        elif (row["RENEWABLE_TYPE"], row["TRADING_HUB"]) in NAMES:
            yield NAMES[row["RENEWABLE_TYPE"], row["TRADING_HUB"]], start, round(float(row["MW"]))


def download(query, start, end):
    stamp = "%Y%m%dT%H:%M-0000"
    url = f"{URL}{query}&startdatetime={start.strftime(stamp)}&enddatetime={end.strftime(stamp)}"
    for wait in (10, 20, 40, 80, 0):
        try:
            with urllib.request.urlopen(url, timeout=120) as answer:
                files = zipfile.ZipFile(io.BytesIO(answer.read()))
            text = files.read(files.namelist()[0]).decode()
            if not text.lstrip().startswith("<"):  # a refusal comes back as XML, even in a file named .csv
                return text
        except (urllib.error.URLError, zipfile.BadZipFile) as problem:
            print(f"retrying: {problem}", file=sys.stderr)
        time.sleep(wait)
    raise SystemExit(f"CAISO wouldn't answer {url}")


def main(first_day):
    start = datetime.fromisoformat(first_day).replace(tzinfo=ZoneInfo("America/Los_Angeles")).astimezone(timezone.utc)
    end = start + timedelta(hours=HOURS)
    series = {name: [None] * HOURS for name in ("priceSP15", "priceNP15", *NAMES.values())}
    at = start
    while at < end:
        until = min(end, at + timedelta(days=30))
        for query in (PRICES, OUTPUT):
            for name, when, value in readings(download(query, at, until)):
                hour = int((when - start).total_seconds() // 3600)
                if 0 <= hour < HOURS:
                    series[name][hour] = value
            time.sleep(7)
        at = until
    missing = {name: values.count(None) for name, values in series.items() if None in values}
    if missing:
        raise SystemExit(f"Hours missing: {missing}")
    about = f"Hourly data for California, from CAISO OASIS (oasis.caiso.com). Prices are day-ahead energy prices at the SP15 and NP15 trading hubs, in cents per MWh (PRC_LMP). Solar and wind are actual output in MW by trading hub (SLD_REN_FCST), after any curtailment. Downloaded {datetime.now():%Y-%m-%d}. energy/fetch_caiso.py downloads it again."
    json.dump({"about": about, "start": start.strftime("%Y-%m-%dT%H:%M:%SZ"), "hours": HOURS, **{k: ",".join(map(str, v)) for k, v in series.items()}}, sys.stdout, indent=0)


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "2025-11-01")
