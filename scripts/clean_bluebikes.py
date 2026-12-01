"""
CS1710 final project - Bluebikes data pipeline (academic year Aug 2025 - May 2026).

Reads the ten monthly Bluebikes trip-history zips for the 2025-26 academic year and the
08.21.26 station list, cleans them, keeps the 12 Harvard-area stations, and
writes the small files the D3 website loads (data/processed/).

Run from the project folder:
    python3 scripts/clean_bluebikes.py

Requires Python 3.9+, pandas and numpy. Takes about 30 seconds.
"""

import json
import re
import zipfile
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
OUT = ROOT / "data" / "processed"

# the 2025-26 academic year, from move-in (August) through Commencement (May)
MONTHS = ["2025-08", "2025-09", "2025-10", "2025-11", "2025-12", "2026-01", "2026-02", "2026-03", "2026-04", "2026-05"]
STATION_FILE = RAW / "-External-_Bluebikes_Station_List__updated_08.21.26_.csv"

TRIP_COLUMNS = [
    "ride_id", "rideable_type", "started_at", "ended_at",
    "start_station_name", "start_station_id", "end_station_name", "end_station_id",
    "start_lat", "start_lng", "end_lat", "end_lng", "member_casual",
]
STATION_COLUMNS = [
    "Name", "Lat", "Long", "Seasonal Status", "Municipality", "Total Docks",
    "Station ID (to match to historic system data)",
]

MIN_MINUTES = 1      # Bluebikes already drops sub-minute trips; kept as an explicit check
MAX_MINUTES = 60     # Milestone 7 cap for ride-time analysis
MIN_ROUTE_KM = 0.3   # docks closer than this are a short walk apart; rides between them are loops
MIN_COMPARE_N = 10   # rides needed on EACH bike type before classic vs electric is compared

# The 12 stations from Milestone 7 (names as they appear in the trip files).
# zone = part of campus; role = side of the morning commute in Milestone 7.
HARVARD_STATIONS = [
    ("Harvard University River Houses at DeWolfe St / Cowperthwaite St", "River Houses", "River", "residential"),
    ("Harvard University Housing - 115 Putnam Ave at Peabody Terrace", "Peabody Terrace", "River", "residential"),
    ("Harvard University Radcliffe Quadrangle at Shepard St / Garden St", "Radcliffe Quad", "Quad", "residential"),
    ("Soldiers Field Park - 111 Western Ave", "Soldiers Field Park", "SEC & Allston", "residential"),
    ("Harvard Square at Mass Ave/ Dunster", "Harvard Sq (Mass Ave)", "Yard & Square", "academic"),
    ("Harvard Square at Brattle St / Eliot St", "Harvard Sq (Brattle)", "Yard & Square", "academic"),
    ("Harvard Kennedy School at Bennett St / Eliot St", "Kennedy School", "Yard & Square", "academic"),
    ("Harvard University Gund Hall at Quincy St / Kirkland St", "Gund Hall", "Yard & Square", "academic"),
    ("Harvard Law School at Mass Ave / Jarvis St", "Law School", "Yard & Square", "academic"),
    ("Harvard University / SEAS Cruft-Pierce Halls at 29 Oxford St", "Oxford St (SEAS)", "Yard & Square", "academic"),
    ("Innovation Lab - 125 Western Ave at Batten Way", "Innovation Lab (Batten Way)", "SEC & Allston", "academic"),
    ("Stadium Rd at Western Ave", "Stadium Rd / Western Ave", "SEC & Allston", "academic"),
]

# Approximate landmark coordinates, used only to sanity-check the station choice.
LANDMARKS = {
    "Harvard Yard": (42.37445, -71.11700),
    "River Houses": (42.36980, -71.11650),
    "Radcliffe Quad": (42.38170, -71.12520),
    "SEC (150 Western Ave)": (42.36370, -71.12490),
}


def haversine_m(lat1, lng1, lat2, lng2):
    lat1, lng1, lat2, lng2 = map(np.radians, (lat1, lng1, lat2, lng2))
    a = np.sin((lat2 - lat1) / 2) ** 2 + np.cos(lat1) * np.cos(lat2) * np.sin((lng2 - lng1) / 2) ** 2
    return 6_371_000 * 2 * np.arcsin(np.sqrt(a))


def norm_name(s):
    s = s.lower().replace("&", " and ")
    s = re.sub(r"[^a-z0-9 ]", " ", s)
    return re.sub(r"\s+", " ", s).strip()


# --------------------------------------------------------------------------- load
def read_month(month):
    """Read one monthly zip; ignores the __MACOSX metadata entries some zips contain."""
    path = RAW / f"{month.replace('-', '')}-bluebikes-tripdata.zip"
    with zipfile.ZipFile(path) as z:
        name = next(n for n in z.namelist() if n.endswith("-tripdata.csv") and not n.startswith("__MACOSX"))
        with z.open(name) as f:
            df = pd.read_csv(f, dtype={"ride_id": str, "start_station_id": str, "end_station_id": str})
    missing = set(TRIP_COLUMNS) - set(df.columns)
    if missing:
        raise ValueError(f"{name} is missing columns {sorted(missing)}")
    for c in ["start_lat", "start_lng", "end_lat", "end_lng"]:
        if not pd.api.types.is_float_dtype(df[c]):
            raise TypeError(f"{name}: {c} should be numeric, got {df[c].dtype}")
    return name, df


def load_stations():
    st = pd.read_csv(STATION_FILE, skiprows=1)  # row 1 is a "Last Updated" banner
    missing = set(STATION_COLUMNS) - set(st.columns)
    if missing:
        raise ValueError(f"station list is missing columns {sorted(missing)}")
    st = st.rename(columns={
        "Name": "name", "Lat": "lat", "Long": "lng", "Seasonal Status": "seasonal",
        "Municipality": "municipality", "Total Docks": "docks",
        "Station ID (to match to historic system data)": "historic_id",
    })
    st["historic_id"] = st["historic_id"].astype(str).str.strip()
    st.loc[st["historic_id"].str.startswith("No ID"), "historic_id"] = ""
    st["norm"] = st["name"].map(norm_name)
    return st


# ------------------------------------------------------------------------ clean
def clean_month(month, df):
    """Returns (valid, ride, log). valid = every trusted dock event (used for
    departures/arrivals, as in Milestone 7); ride = 1-60 min station-to-station rides."""
    log = [("Raw rows", len(df), 0, "")]

    def step(d, mask, label, why):
        removed = int((~mask).sum())
        log.append((label, int(mask.sum()), removed, why))
        return d[mask].copy()

    df["started_at"] = pd.to_datetime(df["started_at"], errors="coerce")
    df["ended_at"] = pd.to_datetime(df["ended_at"], errors="coerce")
    df = step(df, df["started_at"].notna() & df["ended_at"].notna(), "Parseable timestamps", "unparseable start/end")
    df = step(df, ~df["ride_id"].duplicated(), "Unique ride_id", "duplicate ride ids")
    df = step(df, df["rideable_type"].isin(["classic_bike", "electric_bike"]), "Known bike type", "not classic/electric")
    start = pd.Timestamp(month + "-01")
    df = step(df, (df["started_at"] >= start) & (df["started_at"] < start + pd.offsets.MonthBegin(1)),
              "Starts in this month", "started in the previous month")
    df["duration_min"] = (df["ended_at"] - df["started_at"]).dt.total_seconds() / 60
    df = step(df, df["duration_min"] > 0, "Positive duration", "zero or negative duration")
    valid = step(df, df["duration_min"] >= MIN_MINUTES, f"Duration >= {MIN_MINUTES} min", "false starts")
    ride = step(valid, valid["duration_min"] <= MAX_MINUTES, f"Duration <= {MAX_MINUTES} min (ride times only)",
                "leisure loops, unreturned or mis-docked bikes")
    ride = step(ride, ride["start_station_name"].notna() & ride["end_station_name"].notna(),
                "Both stations recorded (ride times only)", "dockless e-bike trips")
    for d in (valid, ride):
        d["month"] = month
        d["start_hour"] = d["started_at"].dt.hour
        d["end_hour"] = d["ended_at"].dt.hour
        # Milestone 7 rule: weekday = Monday-Friday (holidays are not removed)
        d["start_daytype"] = np.where(d["started_at"].dt.dayofweek < 5, "weekday", "weekend")
        d["end_daytype"] = np.where(d["ended_at"].dt.dayofweek < 5, "weekday", "weekend")
    return valid, ride, log


def days_in(month):
    days = pd.date_range(month + "-01", periods=pd.Timestamp(month + "-01").days_in_month, freq="D")
    wk = int((days.dayofweek < 5).sum())
    return {"weekday": wk, "weekend": len(days) - wk}


# --------------------------------------------------------------- station match
def match_stations(trips, st):
    """Trip files use new ids (e.g. M32018); the station list only has pre-2023
    numeric ids, so match by exact name, then normalised name, then <= 75 m."""
    cols = ["name", "trip_station_id", "lat", "lng"]
    ev = pd.concat([
        trips[["start_station_name", "start_station_id", "start_lat", "start_lng"]].set_axis(cols, axis=1),
        trips[["end_station_name", "end_station_id", "end_lat", "end_lng"]].set_axis(cols, axis=1),
    ]).dropna(subset=["name"])
    ts = (ev.groupby("name")
            .agg(trip_station_id=("trip_station_id", lambda s: "|".join(sorted(s.dropna().unique()))),
                 lat=("lat", "median"), lng=("lng", "median"), events=("name", "size"))
            .reset_index())
    by_name = st.set_index("name", drop=False)
    by_norm = st.drop_duplicates("norm").set_index("norm", drop=False)
    rows = []
    for r in ts.itertuples():
        method, hit = "unmatched", None
        if r.name in by_name.index:
            method, hit = "exact name", by_name.loc[r.name]
        elif norm_name(r.name) in by_norm.index:
            method, hit = "normalised name", by_norm.loc[norm_name(r.name)]
        else:
            d = haversine_m(r.lat, r.lng, st["lat"].values, st["lng"].values)
            i = int(np.argmin(d))
            if d[i] <= 75:
                method, hit = f"nearest coords ({d[i]:.0f} m)", st.iloc[i]
        rows.append({
            "trip_station_name": r.name, "trip_station_id": r.trip_station_id, "events": r.events,
            "match_method": method,
            "list_name": None if hit is None else hit["name"],
            "historic_id": None if hit is None else hit["historic_id"],
            "lat": r.lat if hit is None else hit["lat"], "lng": r.lng if hit is None else hit["lng"],
            "docks": None if hit is None else hit["docks"],
        })
    return pd.DataFrame(rows).sort_values("events", ascending=False)


# ------------------------------------------------------------------ aggregates
def station_hourly(valid, ids):
    """Departures by start hour at the start station, arrivals by end hour at the
    end station, per month x day type x hour x bike type."""
    parts = []
    for bike in ["all", "classic_bike", "electric_bike"]:
        df = valid if bike == "all" else valid[valid["rideable_type"] == bike]
        dep = (df[df["start_station_id"].isin(ids)]
               .groupby(["month", "start_station_id", "start_daytype", "start_hour"]).size().rename("departures"))
        arr = (df[df["end_station_id"].isin(ids)]
               .groupby(["month", "end_station_id", "end_daytype", "end_hour"]).size().rename("arrivals"))
        dep.index.names = arr.index.names = ["month", "station_id", "day_type", "hour"]
        full = pd.MultiIndex.from_product([MONTHS, ids, ["weekday", "weekend"], range(24)],
                                          names=["month", "station_id", "day_type", "hour"])
        g = pd.concat([dep, arr], axis=1).reindex(full).fillna(0).astype(int).reset_index()
        g["bike"] = bike
        parts.append(g)
    out = pd.concat(parts)
    # pooled "all" months row = sum of every month
    pooled = out.groupby(["station_id", "day_type", "hour", "bike"], as_index=False)[["departures", "arrivals"]].sum()
    pooled["month"] = "all"
    out = pd.concat([out, pooled])
    ndays = {m: days_in(m) for m in MONTHS}
    ndays["all"] = {k: sum(ndays[m][k] for m in MONTHS) for k in ("weekday", "weekend")}
    out["n_days"] = [ndays[m][d] for m, d in zip(out["month"], out["day_type"])]
    return out[["month", "station_id", "day_type", "hour", "bike", "departures", "arrivals", "n_days"]], ndays


def route_times(ride, stations):
    ids = set(stations["station_id"])
    r = ride[ride["start_station_id"].isin(ids) & ride["end_station_id"].isin(ids)
             & (ride["start_station_id"] != ride["end_station_id"])].copy()
    r_all = r.copy()
    r_all["month"] = "all"
    r = pd.concat([r, r_all])
    parts = []
    for bike in ["all", "classic_bike", "electric_bike"]:
        sub = r if bike == "all" else r[r["rideable_type"] == bike]
        g = (sub.groupby(["month", "start_station_id", "end_station_id"])["duration_min"]
                .agg(n="size", median="median", q1=lambda s: s.quantile(.25), q3=lambda s: s.quantile(.75))
                .reset_index())
        g["bike"] = bike
        parts.append(g)
    out = pd.concat(parts)
    pos = stations.set_index("station_id")
    out["distance_km"] = haversine_m(pos.loc[out.start_station_id, "lat"].values, pos.loc[out.start_station_id, "lng"].values,
                                     pos.loc[out.end_station_id, "lat"].values, pos.loc[out.end_station_id, "lng"].values) / 1000
    for c in ["median", "q1", "q3", "distance_km"]:
        out[c] = out[c].round(3)
    return out[["month", "start_station_id", "end_station_id", "bike", "n", "median", "q1", "q3", "distance_km"]]


def ebike_comparison(rt):
    """Classic vs electric on the SAME route, all months pooled."""
    a = rt[rt.month == "all"]
    c = a[a.bike == "classic_bike"].set_index(["start_station_id", "end_station_id"])
    e = a[a.bike == "electric_bike"].set_index(["start_station_id", "end_station_id"])
    j = c.join(e, lsuffix="_c", rsuffix="_e", how="inner")
    j = j[(j.n_c >= MIN_COMPARE_N) & (j.n_e >= MIN_COMPARE_N) & (j.distance_km_c >= MIN_ROUTE_KM)]
    j["saving"] = j.median_c - j.median_e
    return j


# ------------------------------------------------------------------------ main
def main():
    OUT.mkdir(parents=True, exist_ok=True)
    st = load_stations()
    valids, rides, logs, monthly = [], [], {}, []
    for m in MONTHS:
        name, df = read_month(m)
        v, r, log = clean_month(m, df)
        valids.append(v)
        rides.append(r)
        logs[m] = {"file": name, "steps": [{"step": s, "rows_after": n, "removed": rm, "reason": why} for s, n, rm, why in log]}
        print(f"{m}: {len(df):>8,} raw -> {len(v):>8,} valid -> {len(r):>8,} ride-time")
    valid = pd.concat(valids, ignore_index=True)
    ride = pd.concat(rides, ignore_index=True)

    match = match_stations(valid, st)
    match.to_csv(OUT / "station_match_report.csv", index=False)
    meta = match.set_index("trip_station_name")
    srows = []
    for name, short, zone, role in HARVARD_STATIONS:
        mm = meta.loc[name]
        d = {k: float(haversine_m(mm.lat, mm.lng, *LANDMARKS[k])) for k in LANDMARKS}
        near = min(d, key=d.get)
        srows.append({"station_id": mm.trip_station_id, "name": name, "short": short, "zone": zone, "role": role,
                      "lat": mm.lat, "lng": mm.lng, "docks": int(mm.docks), "historic_id": mm.historic_id,
                      "match_method": mm.match_method, "nearest_landmark": near, "nearest_landmark_m": round(d[near])})
    stations = pd.DataFrame(srows)
    stations.to_csv(OUT / "harvard_stations.csv", index=False)
    ids = list(stations.station_id)

    sh, ndays = station_hourly(valid, ids)
    sh.to_csv(OUT / "station_hourly.csv", index=False)
    rt = route_times(ride, stations)
    rt.to_csv(OUT / "route_times.csv", index=False)
    comp = ebike_comparison(rt)

    # monthly context (Milestone 7, Layla's insights)
    for m in MONTHS:
        v = valid[valid.month == m]
        h = v[v.start_station_id.isin(ids) | v.end_station_id.isin(ids)]
        monthly.append({"month": m, "valid_trips": len(v), "harvard_trips": len(h),
                        "harvard_share_pct": round(100 * len(h) / len(v), 2),
                        "harvard_member_pct": round(100 * (h.member_casual == "member").mean(), 1),
                        "harvard_electric_pct": round(100 * (h.rideable_type == "electric_bike").mean(), 1),
                        "weekdays": ndays[m]["weekday"], "weekend_days": ndays[m]["weekend"]})
    pd.DataFrame(monthly).to_csv(OUT / "monthly_summary.csv", index=False)

    hv = valid[valid.start_station_id.isin(ids) | valid.end_station_id.isin(ids)]
    hr = ride[ride.start_station_id.isin(ids) | ride.end_station_id.isin(ids)]
    pair = ride[ride.start_station_id.isin(ids) & ride.end_station_id.isin(ids) & (ride.start_station_id != ride.end_station_id)]
    summary = {
        "generated_by": "scripts/clean_bluebikes.py",
        "months": MONTHS,
        "days": ndays,
        "rules": {
            "weekday": "Monday-Friday (holidays not removed, as in Milestone 7)",
            "departures": "counted at the start station in the start hour",
            "arrivals": "counted at the end station in the end hour",
            "flow_counts_use": "all valid trips (no duration cap)",
            "ride_times_use": f"rides of {MIN_MINUTES}-{MAX_MINUTES} min with both stations recorded",
            "ebike_comparison": f">= {MIN_COMPARE_N} rides on each bike type, docks >= {MIN_ROUTE_KM} km apart",
        },
        "totals": {
            "raw_trips": int(sum(l["steps"][0]["rows_after"] for l in logs.values())),
            "valid_trips": len(valid), "ride_time_trips": len(ride),
            "harvard_valid_trips": len(hv), "harvard_ride_time_trips": len(hr),
            "harvard_station_pair_trips": len(pair),
            "harvard_share_pct": round(100 * len(hv) / len(valid), 2),
        },
        "ebike": {
            "comparable_routes": int(len(comp)),
            "comparable_rides": int(comp.n_c.sum() + comp.n_e.sum()),
            "median_saving_min": round(float(comp.saving.median()), 2),
            "routes_ebike_faster": int((comp.saving > 0).sum()),
        },
        "cleaning": logs,
        "stations_in_list": len(st),
        "station_match": match.match_method.str.split(" (", regex=False).str[0].value_counts().to_dict(),
    }
    (OUT / "summary.json").write_text(json.dumps(summary, indent=2))

    others = []
    for r in st.itertuples():
        d = {k: haversine_m(r.lat, r.lng, *LANDMARKS[k]) for k in LANDMARKS}
        k = min(d, key=d.get)
        if d[k] <= 600 and r.name not in stations["name"].values:
            others.append({"name": r.name, "nearest_landmark": k, "distance_m": round(d[k])})
    pd.DataFrame(others).sort_values("distance_m").to_csv(OUT / "nearby_stations_not_selected.csv", index=False)

    print(f"\nall months: {summary['totals']['raw_trips']:,} raw, {len(valid):,} valid, "
          f"{len(hv):,} Harvard-area ({summary['totals']['harvard_share_pct']}%)")
    print("wrote", ", ".join(sorted(p.name for p in OUT.iterdir())))


if __name__ == "__main__":
    main()
