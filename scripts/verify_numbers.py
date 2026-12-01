"""
Independent check of the numbers on the website.

Part 1 recomputes figures straight from the RAW zipped trip files with plain pandas
(no code shared with clean_bluebikes.py) and compares them with data/processed/.
Part 2 compares the processed data with numbers published in our Milestone 7
process book, for the two months both datasets share (December 2025 and May 2026).
Run after clean_bluebikes.py:
    python3 scripts/verify_numbers.py
"""
import json
import zipfile
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
RAW, OUT = ROOT / "data" / "raw", ROOT / "data" / "processed"
results = []


def check(label, expected, got, tol=0.05):
    ok = abs(float(expected) - float(got)) <= tol
    results.append(ok)
    print(f"[{'PASS' if ok else 'FAIL'}] {label}: expected {expected} | got {round(float(got), 3)}")


def raw(month):
    with zipfile.ZipFile(RAW / f"{month}-bluebikes-tripdata.zip") as z:
        name = [n for n in z.namelist() if n.endswith(".csv") and not n.startswith("__MACOSX")][0]
        return pd.read_csv(z.open(name), parse_dates=["started_at", "ended_at"])


st = pd.read_csv(OUT / "harvard_stations.csv").set_index("short")
sh = pd.read_csv(OUT / "station_hourly.csv")
rt = pd.read_csv(OUT / "route_times.csv")
summary = json.loads((OUT / "summary.json").read_text())
ids = list(st.station_id)

print("Part 1: raw zip files vs processed files")
may = raw("202605")
may = may[may.started_at >= "2026-05-01"]
hks = st.loc["Kennedy School", "station_id"]
arr = ((may.end_station_id == hks) & (may.ended_at.dt.dayofweek < 5) & may.ended_at.dt.hour.between(6, 9)).sum()
h = sh[(sh.month == "2026-05") & (sh.station_id == hks) & (sh.day_type == "weekday") & (sh.bike == "all") & sh.hour.between(6, 9)]
check("May: Kennedy School weekday 6-10 am arrivals (total)", arr, h.arrivals.sum(), 0)
dep = ((may.start_station_id.isin(ids)) & (may.started_at.dt.dayofweek < 5)).sum()
h = sh[(sh.month == "2026-05") & (sh.day_type == "weekday") & (sh.bike == "all")]
check("May: weekday departures from all 12 stations", dep, h.departures.sum(), 0)
dec = raw("202512")
dec = dec[dec.started_at >= "2025-12-01"]
q, rv = st.loc["Radcliffe Quad", "station_id"], st.loc["River Houses", "station_id"]
dur = (dec.ended_at - dec.started_at).dt.total_seconds() / 60
sel = dec[(dec.start_station_id == q) & (dec.end_station_id == rv) & dur.between(1, 60)]
r = rt[(rt.month == "2025-12") & (rt.start_station_id == q) & (rt.end_station_id == rv) & (rt.bike == "all")].iloc[0]
check("Dec: Quad -> River Houses rides (1-60 min)", len(sel), r.n, 0)
check("Dec: Quad -> River Houses median minutes", dur[sel.index].median(), r["median"], 0.001)
pooled = sh[sh.month == "all"].groupby("bike").departures.sum()
check("Pooled 'all' = sum of every month (departures)", sh[sh.month != "all"].query("bike=='all'").departures.sum(), pooled["all"], 0)
check("Classic + electric = all (departures)", pooled["classic_bike"] + pooled["electric_bike"], pooled["all"], 0)

# full academic year: Quad -> River Houses classic vs e-bike, recomputed from all ten raw files
months = summary["months"]
parts = []
for m in months:
    df = raw(m.replace("-", ""))
    df = df[(df.started_at >= f"{m}-01") & (df.start_station_id == q) & (df.end_station_id == rv)]
    parts.append(df)
yr = pd.concat(parts)
yd = (yr.ended_at - yr.started_at).dt.total_seconds() / 60
yr = yr[yd.between(1, 60)]
yd = yd[yr.index]
a = rt[(rt.month == "all") & (rt.start_station_id == q) & (rt.end_station_id == rv)].set_index("bike")
for bike in ["classic_bike", "electric_bike"]:
    sel_b = yr.rideable_type == bike
    check(f"Year: Quad -> River Houses {bike} rides", sel_b.sum(), a.loc[bike, "n"], 0)
    check(f"Year: Quad -> River Houses {bike} median", yd[sel_b].median(), a.loc[bike, "median"], 0.001)

print("\nPart 2: processed data vs Milestone 7 process book")
m7_may = {"Harvard Sq (Mass Ave)": 12.3, "Kennedy School": 10.6, "Gund Hall": 9.1, "Oxford St (SEAS)": 8.7,
          "Innovation Lab (Batten Way)": 7.6, "Stadium Rd / Western Ave": 7.5, "Harvard Sq (Brattle)": 7.3,
          "Law School": 0.1, "Soldiers Field Park": -3.4, "Radcliffe Quad": -3.7, "River Houses": -5.5,
          "Peabody Terrace": -10.2}
w = sh[(sh.month == "2026-05") & (sh.day_type == "weekday") & (sh.bike == "all") & sh.hour.between(6, 9)]
for name, v in m7_may.items():
    x = w[w.station_id == st.loc[name, "station_id"]]
    check(f"M7 May weekday 6-10 am net, {name}", v, (x.arrivals.sum() - x.departures.sum()) / 21)
check("M7 trips at our stations, December 2025", 14160,
      pd.read_csv(OUT / "monthly_summary.csv").set_index("month").loc["2025-12", "harvard_trips"], 0)
qd = sh[(sh.month == "2026-05") & (sh.station_id == q) & (sh.day_type == "weekday") & (sh.bike == "all")]
qn = (qd.arrivals - qd.departures) / 21
check("M7 Quad down by 8 am (running total from 5 am)", -0.8, qn[qd.hour.between(5, 7)].sum())
check("M7 Quad down by 10 am (running total from 5 am)", -3.6, qn[qd.hour.between(5, 9)].sum())

print(f"\n{sum(results)}/{len(results)} checks passed")
raise SystemExit(0 if all(results) else 1)
