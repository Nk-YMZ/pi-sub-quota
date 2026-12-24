import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { fetchKimiQuota } from "../providers/index.ts";
import { jsonResponse } from "./helpers.ts";

/** fetch fake routing by URL suffix: the /me account body and the /usages body. */
function kimiFetch(me: unknown, usages: unknown, meStatus = 200) {
	return async (url: string | URL | Request): Promise<Response> => {
		const isMe = String(url).endsWith("/me");
		return jsonResponse(isMe ? me : usages, isMe ? meStatus : 200);
	};
}

/** Count-based response shape documented by CodexBar for `GET <base>/coding/v1/usages`. */
const usagesBody = {
	limits: [
		{
			window: { duration: 300, timeUnit: "TIME_UNIT_MINUTE" },
			detail: { limit: "200", used: "139", remaining: "61", resetTime: "2026-01-09T15:23:13.716839300Z" },
		},
	],
};

describe("fetchKimiQuota", () => {
	it("maps the 5-hour rate window and leaves the tier unset without /me", async () => {
		const fetchImpl = async () => jsonResponse(usagesBody);
		const snapshot = await fetchKimiQuota("key", { fetchImpl, now: () => 42 });
		assert.equal(snapshot.kind, "kimi");
		assert.equal(snapshot.fetchedAt, 42);
		// The legacy weekly request count that once backed a limit→tier map is gone: /me is the only source.
		assert.equal(snapshot.planLevel, undefined);
		assert.deepEqual(snapshot.items, [
			{
				type: "window",
				resource: "tokens",
				label: "5h",
				usedPercent: 70,
				resetAt: Date.parse("2026-01-09T15:23:13.716839300Z"),
				durationMs: 5 * 3_600_000,
			},
		]);
	});

	it("derives both endpoint URLs from a custom baseUrl", async () => {
		const seen: string[] = [];
		const fetchImpl = async (url: string | URL | Request) => {
			const target = String(url);
			seen.push(target);
			const usages = { limits: [{ window: { duration: 300 }, detail: { limit: "100", used: "25" } }] };
			return jsonResponse(target.endsWith("/me") ? {} : usages);
		};
		const snapshot = await fetchKimiQuota("key", { fetchImpl, now: () => 1, baseUrl: "https://api.kimi.ai/coding/v1/" });
		assert.deepEqual([...seen].sort(), ["https://api.kimi.ai/coding/v1/me", "https://api.kimi.ai/coding/v1/usages"]);
		assert.deepEqual(snapshot.items, [
			{ type: "window", resource: "tokens", label: "5h", usedPercent: 25, resetAt: undefined, durationMs: 5 * 3_600_000 },
		]);
	});

	it("labels other window durations and skips unknown time units", async () => {
		const fetchImpl = async () =>
			jsonResponse({
				limits: [
					{ window: { duration: 1, timeUnit: "TIME_UNIT_DAY" }, detail: { limit: "100", used: "100" } },
					{ window: { duration: 12, timeUnit: "TIME_UNIT_HOUR" }, detail: { limit: "100", used: "50" } },
					{ window: { duration: 5, timeUnit: "TIME_UNIT_FORTNIGHT" }, detail: { limit: "100", used: "10" } },
				],
			});
		const snapshot = await fetchKimiQuota("key", { fetchImpl, now: () => 1 });
		assert.deepEqual(snapshot.items, [
			{ type: "window", resource: "tokens", label: "12h", usedPercent: 50, resetAt: undefined, durationMs: 12 * 3_600_000 },
			{ type: "window", resource: "tokens", label: "1d", usedPercent: 100, resetAt: undefined, durationMs: 24 * 3_600_000 },
		]);
	});

	it("tolerates a non-array limits field and derives URLs without query or fragment", async () => {
		const seen: string[] = [];
		const fetchImpl = async (url: string | URL | Request) => {
			const target = String(url);
			seen.push(target);
			return jsonResponse(target.endsWith("/me") ? {} : { limits: {}, usages: { limit_5h: { used_ratio: 0.1 } } });
		};
		const snapshot = await fetchKimiQuota("key", {
			fetchImpl,
			now: () => 1,
			baseUrl: "https://api.kimi.com/coding/v1?x=1#frag",
		});
		assert.deepEqual([...seen].sort(), ["https://api.kimi.com/coding/v1/me", "https://api.kimi.com/coding/v1/usages"]);
		assert.deepEqual(snapshot.items, [
			{ type: "window", resource: "tokens", label: "5h", usedPercent: 10, resetAt: undefined, durationMs: 5 * 3_600_000 },
		]);
	});

	it("throws a clear error for an invalid baseUrl", async () => {
		const fetchImpl = async () => jsonResponse({});
		await assert.rejects(() => fetchKimiQuota("key", { fetchImpl, now: () => 1, baseUrl: "not a url" }), /invalid baseUrl/);
	});

	it("treats malformed counts as zero usage and throws when no windows exist", async () => {
		const bogus = async () =>
			jsonResponse({ limits: [{ window: { duration: 300 }, detail: {} }] });
		const snapshot = await fetchKimiQuota("key", { fetchImpl: bogus, now: () => 1 });
		assert.deepEqual(snapshot.items, [
			{ type: "window", resource: "tokens", label: "5h", usedPercent: 0, resetAt: undefined, durationMs: 5 * 3_600_000 },
		]);

		const empty = async () => jsonResponse({});
		await assert.rejects(() => fetchKimiQuota("key", { fetchImpl: empty, now: () => 1 }), /no usage windows/);
	});

	it("reads the tier from /me and derives usage from remaining (new plan format)", async () => {
		const usages = {
			limits: [
				{
					window: { duration: 300, timeUnit: "TIME_UNIT_MINUTE" },
					detail: { limit: "100", remaining: "40", resetTime: "2026-10-21T22:26:52.819308Z" },
				},
			],
		};
		const snapshot = await fetchKimiQuota("key", {
			fetchImpl: kimiFetch({ user_level_name: "Allegretto" }, usages),
			now: () => 1,
		});
		assert.equal(snapshot.planLevel, "Allegretto");
		assert.deepEqual(snapshot.items, [
			{
				type: "window",
				resource: "tokens",
				label: "5h",
				usedPercent: 60,
				resetAt: Date.parse("2026-10-21T22:26:52.819308Z"),
				durationMs: 5 * 3_600_000,
			},
		]);
	});

	it("leaves the tier unset when /me fails or lacks a name", async () => {
		// No fallback: the legacy limit→tier map was keyed by the weekly request count, which is gone.
		const usages = { limits: [{ window: { duration: 300 }, detail: { limit: "100", used: "10" } }] };
		const failed = await fetchKimiQuota("key", { fetchImpl: kimiFetch({}, usages, 500), now: () => 1 });
		assert.equal(failed.planLevel, undefined);
		// The windows survive the failed account call.
		assert.equal(failed.items.length, 1);

		const unnamed = await fetchKimiQuota("key", { fetchImpl: kimiFetch({ user_level_name: "" }, usages), now: () => 1 });
		assert.equal(unnamed.planLevel, undefined);
	});

	it("adds the monthly ratio pool and skips ratios duplicating count-based windows", async () => {
		const usages = {
			limits: [{ window: { duration: 300, timeUnit: "TIME_UNIT_MINUTE" }, detail: { limit: "100", used: "20" } }],
			usages: {
				// The 5h pool repeats the count-based window: the richer counts must win.
				limit_5h: { used_ratio: 0.99, reset_time: "2026-10-21T22:26:51Z" },
				limit_month_total: { used_ratio: 0.25, reset_time: "2026-11-01T00:00:00Z" },
			},
		};
		const snapshot = await fetchKimiQuota("key", { fetchImpl: kimiFetch({}, usages), now: () => 1 });
		assert.deepEqual(snapshot.items, [
			{ type: "window", resource: "tokens", label: "5h", usedPercent: 20, resetAt: undefined, durationMs: 5 * 3_600_000 },
			{
				type: "window",
				resource: "tokens",
				label: "30d",
				usedPercent: 25,
				resetAt: Date.parse("2026-11-01T00:00:00Z"),
				durationMs: 30 * 24 * 3_600_000,
			},
		]);
	});

	it("ignores the retired weekly pool, whatever ratio it reports", async () => {
		// Kimi removed the weekly limit; the pool still rides along in the response
		// reading zero, and a stale non-zero value must not surface as a 7d window either.
		const usages = {
			usages: {
				limit_5h: { used_ratio: 0.12, reset_time: "2026-10-21T22:26:51Z" },
				limit_7d: { used_ratio: 0.98, reset_time: "2026-10-23T11:26:51Z" },
				limit_month_total: { used_ratio: 0.4, reset_time: "2026-11-01T00:00:00Z" },
			},
		};
		const snapshot = await fetchKimiQuota("key", { fetchImpl: kimiFetch({}, usages), now: () => 1 });
		assert.deepEqual(snapshot.items, [
			{
				type: "window",
				resource: "tokens",
				label: "5h",
				usedPercent: 12,
				resetAt: Date.parse("2026-10-21T22:26:51Z"),
				durationMs: 5 * 3_600_000,
			},
			{
				type: "window",
				resource: "tokens",
				label: "30d",
				usedPercent: 40,
				resetAt: Date.parse("2026-11-01T00:00:00Z"),
				durationMs: 30 * 24 * 3_600_000,
			},
		]);
	});

	it("falls back to ratio pools alone when no count-based windows exist", async () => {
		const usages = {
			usages: {
				limit_5h: { used_ratio: "0.5", reset_time: "2026-10-21T22:26:51Z" },
				limit_month_total: { used_ratio: 1 },
			},
		};
		const snapshot = await fetchKimiQuota("key", { fetchImpl: kimiFetch({}, usages), now: () => 1 });
		assert.deepEqual(snapshot.items, [
			{
				type: "window",
				resource: "tokens",
				label: "5h",
				usedPercent: 50,
				resetAt: Date.parse("2026-10-21T22:26:51Z"),
				durationMs: 5 * 3_600_000,
			},
			{ type: "window", resource: "tokens", label: "30d", usedPercent: 100, resetAt: undefined, durationMs: 30 * 24 * 3_600_000 },
		]);
	});

	it("maps a topped-up booster wallet to a remaining/toppedUp balance", async () => {
		// Amounts are fixed-point (÷1e6 = cents), per Kimi's CLI: ¥200 topped up, ¥100 left.
		const usages = {
			limits: [{ window: { duration: 300 }, detail: { limit: "100", used: "60" } }],
			booster_wallet: {
				balance: { type: "BOOSTER", amount: "20000000000", amountLeft: "10000000000" },
				monthlyChargeLimit: { currency: "CNY", priceInCents: "20000" },
				monthlyUsed: { currency: "CNY", priceInCents: "5000" },
			},
		};
		const snapshot = await fetchKimiQuota("key", { fetchImpl: kimiFetch({}, usages), now: () => 1 });
		assert.deepEqual(snapshot.items.at(-1), {
			type: "balance",
			symbol: "¥",
			total: 100,
			granted: 0,
			toppedUp: 200,
			label: "booster",
		});
	});

	it("keeps an empty booster wallet (inactive, no amount) out of the snapshot", async () => {
		const usages = {
			limits: [{ window: { duration: 300 }, detail: { limit: "100", used: "0" } }],
			booster_wallet: {
				// Real shape of an inactive wallet: metadata only, no amounts.
				balance: { feature: "FEATURE_OMNI", type: "BOOSTER", unit: "UNIT_CURRENCY" },
				status: "STATUS_DISABLED",
				topupLimit: { currency: "CNY", priceInCents: "300000" },
				monthlyUsed: { currency: "CNY", priceInCents: "0" },
			},
		};
		const snapshot = await fetchKimiQuota("key", {
			fetchImpl: kimiFetch({ user_level_name: "Allegretto" }, usages),
			now: () => 1,
		});
		assert.equal(snapshot.planLevel, "Allegretto");
		assert.ok(snapshot.items.every((item) => item.type !== "balance"));
	});
});
