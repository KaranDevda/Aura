"""Moss latency benchmark. Times moss/fastlane-1 only: no speech, no tools, no database.

TTFT = the moment before the HTTP request is sent -> the first response.output_text.delta is parsed.
CLI: python -m app.services.benchmark --n 30
"""
import argparse
import asyncio
import csv
import json
import platform
import time
from pathlib import Path

from ..database import SessionLocal, init_engine
from ..models import BenchmarkRun
from .events import EngineError, RoundDone
from .moss_client import MossClient, close_moss, get_moss

PROMPTS = [
    "Hello!", "Hi, who am I speaking with?", "Namaste, kaise hain aap?", "Good evening.", "Thank you so much.", "Okay, one moment please.",
    "What can you help me with?", "Aap kya kya kar sakte ho?", "Can you speak Hindi?", "Do you speak English?", "Mera order abhi tak nahi aaya.",
    "I want to check on my order.", "My delivery is late.", "Mujhe order cancel karna hai.", "I would like to return something.",
    "My refund has not arrived.", "Mera refund kab aayega?", "Can someone call me back?", "Mujhe manager se baat karni hai.",
    "I don't have my order ID with me.", "Where can I find my order ID?", "Order ID kahan milega?",
    "The item I received is damaged.", "I ordered the wrong size.", "Actually, never mind.", "Wait, can you repeat that?", "Phir se boliye?",
    "I'm in a hurry.", "That sounds good.", "Goodbye, have a nice day.",
]
INSTRUCTIONS = ("You are the support agent for Nivara Commerce on a live voice call. Reply in one short sentence, in the customer's language "
                "(English, Hindi or Hinglish). Never invent order details.")
METHOD = ("Client-side monotonic clock. Starts immediately before the HTTP request is sent and stops when the first response.output_text.delta is "
          "parsed. Includes network time and any retries. Moss reply cache off. Sequential requests on one warm connection. Excludes speech and tools.")


def percentile(values: list[float], p: float) -> float | None:
    """Linear interpolation between closest ranks."""
    if not values:
        return None
    v = sorted(values)
    k = (len(v) - 1) * p / 100
    lo = int(k)
    return v[lo] + (v[min(lo + 1, len(v) - 1)] - v[lo]) * (k - lo)


def summarize(samples: list[dict]) -> dict:
    ok = [s["ttft_ms"] for s in samples if s.get("ttft_ms") is not None]
    stats = {f"p{p}": percentile(ok, p) for p in (50, 95)}
    return {"n": len(samples), "succeeded": len(ok), "failed": len(samples) - len(ok), **stats, "min": min(ok, default=None),
            "max": max(ok, default=None), "under_200": sum(x < 200 for x in ok)}


async def one(client: MossClient, prompt: str) -> dict:
    try:
        async for ev in client.stream(instructions=INSTRUCTIONS, input=[{"role": "user", "content": prompt}], max_output_tokens=60):
            if isinstance(ev, RoundDone):
                return {"prompt": prompt, "ttft_ms": ev.ttft_ms, "total_ms": ev.total_ms, "request_id": ev.request_id, "cached_tokens": ev.cached_tokens}
    except EngineError as e:
        return {"prompt": prompt, "ttft_ms": None, "error": e.code}
    return {"prompt": prompt, "ttft_ms": None, "error": "no_reply"}


async def run(run_id: str, client: MossClient, n: int, spacing_s: float = 0.6):
    samples: list[dict] = []
    status = "completed"
    try:
        for _ in range(2):  # warm-up, not scored
            await one(client, "Hello")
            await asyncio.sleep(spacing_s)
        for i in range(n):
            started = time.monotonic()
            samples.append(await one(client, PROMPTS[i % len(PROMPTS)]))
            with SessionLocal() as db:
                row = db.get(BenchmarkRun, run_id)
                row.samples, row.summary = list(samples), summarize(samples)
                db.commit()
            if samples[-1].get("error") in ("authentication_error", "usage_limit_exceeded"):
                status = "failed"
                break
            await asyncio.sleep(max(0, spacing_s - (time.monotonic() - started)))  # stay under 120 requests a minute
        if not any(s.get("ttft_ms") for s in samples):
            status = "failed"
    except Exception:
        status = "failed"
        raise
    finally:
        with SessionLocal() as db:
            db.get(BenchmarkRun, run_id).status = status
            db.commit()


def create(client: MossClient, n: int) -> str:
    config = {"model": client.model, "endpoint": str(client._http.base_url), "n": n, "warmup": 2, "max_output_tokens": 60, "stream": True,
              "concurrency": 1, "host": f"{platform.system()} {platform.machine()}", "method": METHOD}
    with SessionLocal() as db:
        row = BenchmarkRun(config=config)
        db.add(row)
        db.commit()
        return row.id


async def _main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--n", type=int, default=30)
    p.add_argument("--out", type=Path, default=Path("benchmark-results"))
    a = p.parse_args()
    init_engine()
    client = get_moss()
    if not client:
        raise SystemExit("Set MOSS_PROJECT_ID and MOSS_PROJECT_KEY in backend/.env first.")
    run_id = create(client, a.n)
    await run(run_id, client, a.n)
    with SessionLocal() as db:
        row = db.get(BenchmarkRun, run_id)
    await close_moss()
    a.out.mkdir(exist_ok=True)
    (a.out / f"{run_id}.json").write_text(json.dumps({"config": row.config, "summary": row.summary, "samples": row.samples}, indent=2, ensure_ascii=False))
    with open(a.out / f"{run_id}.csv", "w", newline="") as f:
        w = csv.DictWriter(f, ["prompt", "ttft_ms", "total_ms", "request_id", "cached_tokens", "error"])
        w.writeheader()
        w.writerows(row.samples)
    print(json.dumps(row.summary, indent=2))
    print(f"Raw samples: {a.out / run_id}.json and .csv")


if __name__ == "__main__":
    asyncio.run(_main())
