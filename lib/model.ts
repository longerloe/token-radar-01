// The token radar's model, radar-2 (METHOD.md): one snapshot of the protocol universe in,
// one ranked board out.
//
// The board covers every slug in the snapshot's watchlist (the floor, never a ceiling) and adds
// every other pre-token protocol below the watchlist floor that passes the watchlist's own
// exclusion rules. A protocol is pre-token when its record carries no token at all (no market
// cap, no CoinGecko id, no symbol); live-token protocols are kept apart and shown as the
// market's own values, never mixed into the ranked board.
//
// Implied value follows only from the snapshot's own figures:
//
//   multiple   = the protocol's category mcap/TVL median over issued-token comparables
//                (n >= 5), shrunk toward the global median with w = n / (n + 5);
//                the global median when n < 5; winsorized to [0.10, 0.55]
//   growth     = clamp(change_7d, -50, +50) per cent; null counts as 0
//   growthMult = (1 + growth / 100) ^ 0.5
//   maturity   = 0.60 + 0.40 * ln(1 + min(age_days, 1825)) / ln(1826)
//                (age_days unknown: the board's known-age median, 418 on this snapshot)
//   breadth    = 1 + 0.02 * min(max(chains - 1, 0), 4)
//   implied    = max(1, round(tvl_usd * multiple * growthMult * maturity * breadth))
//
// No protocol name is ever special-cased: the same function scores every row. No randomness,
// no system time, no network: every constant the model needs is recomputed from the snapshot.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants (METHOD.md section 3). */
export interface ModelConstants {
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_cap_days: number;
  breadth_per_chain: number;
  breadth_max_extra_chains: number;
  shrinkage_k: number;
  multiple_low: number;
  multiple_high: number;
}

export const MODEL: ModelConstants = {
  growth_floor: -50,
  growth_cap: 50,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_cap_days: 1825,
  breadth_per_chain: 0.02,
  breadth_max_extra_chains: 4,
  shrinkage_k: 5,
  multiple_low: 0.1,
  multiple_high: 0.55,
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-2';

/** How many rows the board holds on this snapshot: 40 watchlist + 138 below the floor. */
export const EXPECTED_BOARD_ROWS = 178;

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** The exact formula string the dashboard's method panel shows (board-spec.md section 6). */
export const MODEL_FORMULA =
  'implied = round(TVL × multiple(category) × (1+clamp(change_7d,−50,50)/100)^0.5 × (0.60+0.40×ln(1+min(age,1825))/ln(1826)) × (1+0.02×min(max(chains−1,0),4)))';

/** One row's score breakdown, as board.json and data.js carry it (board-spec.md section 3). */
export interface ScoreBreakdown {
  tvl_usd: number;
  multiple: number;
  multiple_source: 'category' | 'global';
  comparable_n: number;
  growth_pct_raw: number | null;
  growth_pct_used: number;
  growth_unknown: boolean;
  growth_multiplier: number;
  age_days: number | null;
  age_used_days: number;
  age_estimated: boolean;
  maturity_multiplier: number;
  chains_count: number;
  breadth_multiplier: number;
  model_version: string;
}

/** One row of board.json: the ranked board's row (board-spec.md section 2). */
export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  token_status: 'pre-token';
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  age_days: number | null;
  is_watchlist: boolean;
  score_breakdown: ScoreBreakdown;
  farm_steps: string[];
}

/** A board row's compact form for data.js (board-spec.md section 6). */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  is_watchlist: boolean;
  score_breakdown: ScoreBreakdown;
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so the board shows the market's own value. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  mcap_tvl_ratio: number;
}

/** One category's calibrated multiple, for the dashboard's calibration table. */
export interface CategoryMultiple {
  multiple: number;
  comparable_n: number;
  source: 'category' | 'global';
}

/** Everything the dashboard needs: the board, the live set, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  model_formula: string;
  calibration: {
    global_median: number;
    category_multiples: Record<string, CategoryMultiple>;
    median_age_days: number;
  };
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const LN_1826 = Math.log(1826);

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Round to 6 decimal places (the breakdown's display precision; scoring uses full precision). */
const round6 = (n: number): number => Math.round(n * 1e6) / 1e6;

/** Round to 4 decimal places (the Live view's mcap/TVL ratio). */
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** Code-unit order, the tie-break the board and every sorted list use. */
const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The standard median: the middle value, or the mean of the two middles. */
export function median(values: number[]): number {
  const xs = [...values].sort((a, b) => a - b);
  const n = xs.length;
  if (n === 0) throw new SnapshotError('median of no values');
  return n % 2 === 1 ? xs[(n - 1) / 2]! : (xs[n / 2 - 1]! + xs[n / 2]!) / 2;
}

/**
 * The upper median: sorted[floor(n / 2)]. The board's known ages number 172 (even), whose two
 * middles are 414 and 418; METHOD.md states the board's known-age median as 418, which is this
 * upper median. Ratio medians use the standard median above; the age median follows the method
 * document's stated 418.
 */
export function medianUpper(values: number[]): number {
  const xs = [...values].sort((a, b) => a - b);
  if (xs.length === 0) throw new SnapshotError('median of no values');
  return xs[Math.floor(xs.length / 2)]!;
}

// ---------------------------------------------------------------- exclusions

/** Categories the watchlist rule excludes: wrapped, staked, bridged and exchange products. */
export const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** Exchange names a protocol name must not start with (the watchlist rule). */
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** A whole word wrapped, staked or staking anywhere in the name, any case. */
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/**
 * Whether a protocol is one the board may rank: pre-token, not in an excluded category, its name
 * carrying no wrapped/staked word, starting with no exchange name, and ending in no version
 * marker. These are the watchlist rule's observable parts, applied to every board row alike.
 */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIXES.some((prefix) => p.name.startsWith(prefix))) return false;
  if (VERSIONED.test(p.name)) return false;
  return true;
}

// ---------------------------------------------------------------- calibration

/** The snapshot-derived calibration the scorer runs on (METHOD.md section 3.1). */
export interface Calibration {
  global_median: number;
  multiples: Map<string, { multiple: number; comparable_n: number; source: 'category' | 'global' }>;
  median_age_days: number;
}

/**
 * The comparable set: issued-token protocols (any token field non-null) with a recorded market
 * cap, outside the six excluded categories. A market cap of exactly 0 is no recorded market cap:
 * nine such rows exist, and leaving them out is what reproduces METHOD.md's n = 95 and global
 * median 0.236 (with them in, n = 104 and the median is 0.193).
 */
export function comparableProtocols(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter(
    (p) =>
      (p.mcap_usd !== null || p.gecko_id !== null || p.symbol !== null) &&
      p.mcap_usd !== null &&
      p.mcap_usd !== 0 &&
      (p.category === null || !EXCLUDED_CATEGORIES.has(p.category)),
  );
}

/** The calibration for a snapshot, given the board's known-age median in days. */
export function calibrate(snapshot: Snapshot, medianAgeDays: number): Calibration {
  const comparables = comparableProtocols(snapshot);
  const ratios = comparables.map((p) => p.mcap_usd! / p.tvl_usd);
  const globalMedian = median(ratios);
  const byCategory = new Map<string, number[]>();
  for (const p of comparables) {
    const key = p.category ?? '';
    const list = byCategory.get(key);
    if (list === undefined) byCategory.set(key, [p.mcap_usd! / p.tvl_usd]);
    else list.push(p.mcap_usd! / p.tvl_usd);
  }
  const multiples = new Map<string, { multiple: number; comparable_n: number; source: 'category' | 'global' }>();
  for (const [category, values] of byCategory) {
    const n = values.length;
    if (n >= MODEL.shrinkage_k) {
      const w = n / (n + MODEL.shrinkage_k);
      const raw = w * median(values) + (1 - w) * globalMedian;
      const multiple = Math.min(MODEL.multiple_high, Math.max(MODEL.multiple_low, raw));
      multiples.set(category, { multiple, comparable_n: n, source: 'category' });
    } else {
      const multiple = Math.min(MODEL.multiple_high, Math.max(MODEL.multiple_low, globalMedian));
      multiples.set(category, { multiple, comparable_n: n, source: 'global' });
    }
  }
  return { global_median: globalMedian, multiples, median_age_days: medianAgeDays };
}

/** A category's multiple: its calibrated value, or the global median when it has no comparables. */
function multipleFor(category: string | null, calibration: Calibration): { multiple: number; source: 'category' | 'global'; comparable_n: number } {
  const entry = category === null ? undefined : calibration.multiples.get(category);
  if (entry !== undefined) return { multiple: entry.multiple, source: entry.source, comparable_n: entry.comparable_n };
  const multiple = Math.min(MODEL.multiple_high, Math.max(MODEL.multiple_low, calibration.global_median));
  return { multiple, source: 'global', comparable_n: 0 };
}

// ---------------------------------------------------------------- scoring

/** The full-precision score of one protocol, before the breakdown is rounded for display. */
export interface ScoredProtocol {
  implied: number;
  breakdown: ScoreBreakdown;
  /** The multipliers at full precision, for the ±$1 self-check (the stored ones are 6dp). */
  precise: { multiple: number; growth: number; maturity: number; breadth: number };
}

export function scoreProtocol(p: SnapshotProtocol, asOf: string, calibration: Calibration): ScoredProtocol {
  const age = ageDays(asOf, p.listed_at);
  const { multiple, source, comparable_n } = multipleFor(p.category, calibration);
  const growthUnknown = p.change_7d === null;
  const growthPctUsed = growthUnknown ? 0 : Math.min(MODEL.growth_cap, Math.max(MODEL.growth_floor, finite(p.change_7d, 0)));
  const growthMult = (1 + growthPctUsed / 100) ** 0.5;
  const ageUsed = age ?? calibration.median_age_days;
  const maturityMult =
    MODEL.maturity_floor + (MODEL.maturity_range * Math.log(1 + Math.min(ageUsed, MODEL.maturity_cap_days))) / LN_1826;
  const chainsCount = p.chains.length === 0 ? 1 : p.chains.length;
  const breadthMult = 1 + MODEL.breadth_per_chain * Math.min(Math.max(chainsCount - 1, 0), MODEL.breadth_max_extra_chains);
  const implied = Math.max(1, Math.round(p.tvl_usd * multiple * growthMult * maturityMult * breadthMult));
  return {
    implied,
    breakdown: {
      tvl_usd: p.tvl_usd,
      multiple: round6(multiple),
      multiple_source: source,
      comparable_n,
      growth_pct_raw: p.change_7d,
      growth_pct_used: growthPctUsed,
      growth_unknown: growthUnknown,
      growth_multiplier: round6(growthMult),
      age_days: age,
      age_used_days: ageUsed,
      age_estimated: p.listed_at === null,
      maturity_multiplier: round6(maturityMult),
      chains_count: chainsCount,
      breadth_multiplier: round6(breadthMult),
      model_version: MODEL_VERSION,
    },
    precise: { multiple, growth: growthMult, maturity: maturityMult, breadth: breadthMult },
  };
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/**
 * The protocols the board ranks, strongest first, with ranks 1..n. The watchlist is taken whole;
 * below the floor, every rankable pre-token protocol is added (138 on this snapshot). A protocol
 * above the floor that the watchlist leaves out is never added: the house already screened those
 * on information the snapshot does not carry, and the board does not overrule that exclusion.
 */
export function buildBoard(snapshot: Snapshot): BoardRow[] {
  const index = bySlug(snapshot.protocols);
  const watchlist = new Set(snapshot.watchlist);
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd) chosen.set(p.slug, p);
  }
  const knownAges = [...chosen.values()].map((p) => ageDays(snapshot.as_of, p.listed_at)).filter((a): a is number => a !== null);
  const calibration = calibrate(snapshot, medianUpper(knownAges));
  const scored = [...chosen.values()].map((p) => ({ p, scored: scoreProtocol(p, snapshot.as_of, calibration) }));
  scored.sort(
    (a, b) =>
      b.scored.implied - a.scored.implied ||
      b.p.tvl_usd - a.p.tvl_usd ||
      byCodeUnit(a.p.slug, b.p.slug),
  );
  return scored.map((s, i) => ({
    slug: s.p.slug,
    name: s.p.name,
    rank: i + 1,
    implied_value_usd: s.scored.implied,
    token_status: 'pre-token' as const,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    age_days: s.scored.breakdown.age_days,
    is_watchlist: watchlist.has(s.p.slug),
    score_breakdown: s.scored.breakdown,
    farm_steps: farmSteps(s.p, s.scored.breakdown.age_used_days),
  }));
}

// ---------------------------------------------------------------- farm steps

/** How much capital one farm position needs, from the protocol's own TVL (board-spec.md 5.1). */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 1_000_000_000) return 250;
  if (p.tvl_usd >= 100_000_000) return 150;
  if (p.tvl_usd >= 25_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age used by the model (board-spec.md 5.1). */
function holdDaysFor(ageUsedDays: number): number {
  if (ageUsedDays < 180) return 60;
  if (ageUsedDays < 365) return 45;
  return 30;
}

/** The main chain's typical gas, from the chains array's first entry (board-spec.md 5.1). */
function gasFor(chain: string | null): string {
  const L2 = new Set(['Arbitrum', 'Optimism', 'Base', 'Polygon', 'zkSync Era', 'Linea', 'Scroll', 'Blast', 'Mode', 'Ink']);
  const NON_EVM = new Set(['Solana', 'Sui', 'Aptos', 'TON', 'Near', 'Starknet']);
  if (chain === 'Ethereum') return '约 $5–15 每笔交易（典型）';
  if (chain !== null && L2.has(chain)) return '约 $1 以下每笔交易（典型）';
  if (chain !== null && NON_EVM.has(chain)) return '约 $0.20 以下每笔交易（典型）';
  if (chain === 'Bitcoin') return '约 $2–5 每笔交易（典型）';
  return '约几美元每笔交易（典型）';
}

/**
 * The eight farm-plan families (board-spec.md 5.2). `{name}`, `{chain}`, `{capital}`, `{gas}`
 * and `{hold}` are slots; no template names any protocol, carries a URL, or states a fact the
 * snapshot does not carry. Steps that mention points or rewards use the conditional form: check
 * the protocol's own page first, and only then follow whatever it publishes.
 */
const FARM_FAMILIES: Record<string, string[]> = {
  F1: [
    '建一个只放 farming 资金的新钱包，把助记词离线保存，不与主钱包混用。Cost: 建钱包免费，首笔交易 gas {gas}。Time: 5 分钟。',
    '在 {chain} 上把 {capital} 美元的 USDC 存入 {name} 的存款池，保持仓位敞开。Cost: {capital} 美元本金 + gas {gas}。Time: 15 分钟。',
    '用存入资产的一小部分借一笔小额资产再还回，完成一次完整的借贷循环。Cost: 借款利息按池子利率计，一般不到 $1 + gas {gas}。Time: 10 分钟。',
    '每周回来看一次：检查存款利率与仓位健康度，必要时补一点保证金。Cost: 每周约 gas {gas}。Time: 每周 10 分钟。',
    '至少持有 {hold} 天，让仓位跨过不止一次快照周期。Cost: {capital} 美元本金留在仓位里。Time: {hold} 天。',
    '取款前先打开 {name} 自己的页面，确认它有没有积分或奖励计划；如果有，按它公布的规则核对自己的资格再领，永远只点它自己公布的链接。Cost: 查询免费，领奖只付 gas。Time: 10 分钟。',
    '把钱包地址、每笔交易哈希与日期记进 farming 日志，方便以后复盘或平仓。Cost: 免费。Time: 5 分钟。',
  ],
  F2: [
    '建一个只放 farming 资金的新钱包，把助记词离线保存，不与主钱包混用。Cost: 建钱包免费，首笔交易 gas {gas}。Time: 5 分钟。',
    '在 {chain} 上把 {capital} 美元按约一半 USDC、一半配对资产的比例存入 {name} 的主池，做流动性提供者。Cost: {capital} 美元本金 + gas {gas}。Time: 15 分钟。',
    '在池子里做一笔小额兑换，确认自己的仓位能正常进出、价格显示无异常。Cost: 兑换金额 $5 以内 + gas {gas}。Time: 10 分钟。',
    '每周检查一次价格区间与无常损失，区间跑偏了就按池子规则调整一次。Cost: 每周约 gas {gas}。Time: 每周 10 分钟。',
    '至少持有 {hold} 天，让仓位跨过不止一次快照周期。Cost: {capital} 美元本金留在池子里。Time: {hold} 天。',
    '取款前先打开 {name} 自己的页面，确认它有没有积分或奖励计划；如果有，按它公布的规则核对自己的资格再领，永远只点它自己公布的链接。Cost: 查询免费，领奖只付 gas。Time: 10 分钟。',
    '把钱包地址、每笔交易哈希与日期记进 farming 日志，方便以后复盘或平仓。Cost: 免费。Time: 5 分钟。',
  ],
  F3: [
    '建一个只放 farming 资金的新钱包，把助记词离线保存，不与主钱包混用。Cost: 建钱包免费，首笔交易 gas {gas}。Time: 5 分钟。',
    '在 {chain} 上把 {capital} 美元 USDC 存入 {name} 的一个金库，拿到金库份额并保留。Cost: {capital} 美元本金 + gas {gas}。Time: 15 分钟。',
    '读一遍金库的策略说明与费用页，记下它投什么资产、收多少管理费与业绩费。Cost: 免费。Time: 15 分钟。',
    '每周查看一次金库净值与份额变化，确认资金按策略说明在运作。Cost: 免费查看。Time: 每周 10 分钟。',
    '至少持有 {hold} 天，让仓位跨过不止一次快照周期。Cost: {capital} 美元本金留在金库里。Time: {hold} 天。',
    '取款前先打开 {name} 自己的页面，确认它有没有积分或奖励计划；如果有，按它公布的规则核对自己的资格再领，永远只点它自己公布的链接。Cost: 查询免费，领奖只付 gas。Time: 10 分钟。',
    '把钱包地址、每笔交易哈希与日期记进 farming 日志，方便以后复盘或平仓。Cost: 免费。Time: 5 分钟。',
  ],
  F4: [
    '建一个只放 farming 资金的新钱包，把助记词离线保存，不与主钱包混用。Cost: 建钱包免费，首笔交易 gas {gas}。Time: 5 分钟。',
    '在 {chain} 上用 {capital} 美元铸造或买入 {name} 的生息资产并持有，确认它开始计息。Cost: {capital} 美元本金 + gas {gas}。Time: 15 分钟。',
    '读一遍资产的底层说明与赎回规则，记下赎回要等多久、有没有锁定期。Cost: 免费。Time: 15 分钟。',
    '每周核对一次持仓数量与累计收益，确认收益按说明到账。Cost: 免费查看。Time: 每周 10 分钟。',
    '至少持有 {hold} 天，让仓位跨过不止一次快照周期。Cost: {capital} 美元本金留在持仓里。Time: {hold} 天。',
    '取款前先打开 {name} 自己的页面，确认它有没有积分或奖励计划；如果有，按它公布的规则核对自己的资格再领，永远只点它自己公布的链接。Cost: 查询免费，领奖只付 gas。Time: 10 分钟。',
    '把钱包地址、每笔交易哈希与日期记进 farming 日志，方便以后复盘或平仓。Cost: 免费。Time: 5 分钟。',
  ],
  F5: [
    '建一个只放 farming 资金的新钱包，把助记词离线保存，不与主钱包混用。Cost: 建钱包免费，首笔交易 gas {gas}。Time: 5 分钟。',
    '在 {chain} 上把 {capital} 美元存入 {name} 的收益策略，确认仓位已激活并开始计息。Cost: {capital} 美元本金 + gas {gas}。Time: 15 分钟。',
    '读一遍策略说明，记下收益从哪里来、策略有没有杠杆、最大回撤条款是什么。Cost: 免费。Time: 15 分钟。',
    '每周检查一次收益率与仓位状态，收益率偏离说明太多就先小额赎回验证出口通畅。Cost: 每周约 gas {gas}。Time: 每周 10 分钟。',
    '至少持有 {hold} 天，让仓位跨过不止一次快照周期。Cost: {capital} 美元本金留在策略里。Time: {hold} 天。',
    '取款前先打开 {name} 自己的页面，确认它有没有积分或奖励计划；如果有，按它公布的规则核对自己的资格再领，永远只点它自己公布的链接。Cost: 查询免费，领奖只付 gas。Time: 10 分钟。',
    '把钱包地址、每笔交易哈希与日期记进 farming 日志，方便以后复盘或平仓。Cost: 免费。Time: 5 分钟。',
  ],
  F6: [
    '建一个只放 farming 资金的新钱包，把助记词离线保存，不与主钱包混用。Cost: 建钱包免费，首笔交易 gas {gas}。Time: 5 分钟。',
    '在 {chain} 上把 {capital} 美元 USDC 存入 {name} 当保证金，开一笔小额对冲仓位，不要满仓。Cost: {capital} 美元本金 + gas {gas}。Time: 15 分钟。',
    '设好止损线并记下来：保证金亏到预设比例就平仓，不补仓硬扛。Cost: 平仓时 gas {gas}。Time: 10 分钟。',
    '每周做一次小额交易，保持账户有真实活动记录，但单笔金额不超过本金的十分之一。Cost: 每周约 gas {gas}，交易金额自定。Time: 每周 10 分钟。',
    '至少保持活跃 {hold} 天，让交易记录跨过不止一次快照周期。Cost: {capital} 美元本金留在账户里。Time: {hold} 天。',
    '取款前先打开 {name} 自己的页面，确认它有没有积分或奖励计划；如果有，按它公布的规则核对自己的资格再领，永远只点它自己公布的链接。Cost: 查询免费，领奖只付 gas。Time: 10 分钟。',
    '把钱包地址、每笔交易哈希与日期记进 farming 日志，方便以后复盘或平仓。Cost: 免费。Time: 5 分钟。',
  ],
  F7: [
    '建一个只放 farming 资金的新钱包，把助记词离线保存，不与主钱包混用。Cost: 建钱包免费，首笔交易 gas {gas}。Time: 5 分钟。',
    '在 {chain} 上通过 {name} 质押或存入 {capital} 美元等值的链原生资产，拿到质押凭证并保留。Cost: {capital} 美元本金 + gas {gas}。Time: 15 分钟。',
    '读一遍解锁规则，记下 unstake 要等多久、有没有惩罚期。Cost: 免费。Time: 15 分钟。',
    '每周查看一次质押收益与凭证余额，确认收益正常到账。Cost: 免费查看。Time: 每周 10 分钟。',
    '至少持有 {hold} 天，让仓位跨过不止一次快照周期。Cost: {capital} 美元本金留在质押里。Time: {hold} 天。',
    '取款前先打开 {name} 自己的页面，确认它有没有积分或奖励计划；如果有，按它公布的规则核对自己的资格再领，永远只点它自己公布的链接。Cost: 查询免费，领奖只付 gas。Time: 10 分钟。',
    '把钱包地址、每笔交易哈希与日期记进 farming 日志，方便以后复盘或平仓。Cost: 免费。Time: 5 分钟。',
  ],
  F8: [
    '建一个只放 farming 资金的新钱包，把助记词离线保存，不与主钱包混用。Cost: 建钱包免费，首笔交易 gas {gas}。Time: 5 分钟。',
    '在 {chain} 上把 {capital} 美元 USDC 存入 {name} 的主功能入口并完成一次真实使用，保留交易记录。Cost: {capital} 美元本金 + gas {gas}。Time: 15 分钟。',
    '读一遍协议的费用与退出规则，记下取钱要等多久、有没有锁定期。Cost: 免费。Time: 15 分钟。',
    '每周使用一次协议的核心功能，保持账户有真实活动记录。Cost: 每周约 gas {gas}。Time: 每周 10 分钟。',
    '至少持有 {hold} 天，让活动跨过不止一次快照周期。Cost: {capital} 美元本金留在协议里。Time: {hold} 天。',
    '取款前先打开 {name} 自己的页面，确认它有没有积分或奖励计划；如果有，按它公布的规则核对自己的资格再领，永远只点它自己公布的链接。Cost: 查询免费，领奖只付 gas。Time: 10 分钟。',
    '把钱包地址、每笔交易哈希与日期记进 farming 日志，方便以后复盘或平仓。Cost: 免费。Time: 5 分钟。',
  ],
};

/** A category's farm-plan family (board-spec.md 5.2); anything unlisted is the generic family. */
function familyFor(category: string | null): string[] {
  switch (category) {
    case 'Lending':
    case 'CDP':
    case 'Collateral Markets':
    case 'Uncollateralized Lending':
      return FARM_FAMILIES.F1!;
    case 'Dexs':
    case 'Liquidity Manager':
    case 'Leveraged Farming':
      return FARM_FAMILIES.F2!;
    case 'Risk Curators':
    case 'Onchain Capital Allocator':
    case 'Yield Aggregator':
      return FARM_FAMILIES.F3!;
    case 'RWA':
    case 'Stablecoin Wrapper':
    case 'Dual-Token Stablecoin':
    case 'Indexes':
      return FARM_FAMILIES.F4!;
    case 'Yield':
    case 'Basis Trading':
      return FARM_FAMILIES.F5!;
    case 'Derivatives':
    case 'Prediction Market':
    case 'Interest Rate Derivatives':
      return FARM_FAMILIES.F6!;
    case 'Chain':
    case 'Restaking':
    case 'Staking Pool':
    case 'Farm':
    case 'Anchor BTC':
    case 'Decentralized BTC':
      return FARM_FAMILIES.F7!;
    default:
      return FARM_FAMILIES.F8!;
  }
}

/**
 * A protocol's farm plan: 7 steps, each an action with its cost and time. If filling a template
 * ever pushed the third step past 600 characters, its optional "确认……" clause is dropped first
 * (board-spec.md 5.3); anything still out of bounds is left for boardIssue to refuse loudly.
 */
export function farmSteps(p: SnapshotProtocol, ageUsedDays: number): string[] {
  const chain = p.chains.length > 0 ? p.chains[0]! : null;
  const slots: Record<string, string> = {
    '{name}': p.name,
    '{chain}': chain ?? '主链',
    '{capital}': String(capitalFor(p)),
    '{gas}': gasFor(chain),
    '{hold}': String(holdDaysFor(ageUsedDays)),
  };
  const fill = (template: string): string => {
    let out = template;
    for (const [key, value] of Object.entries(slots)) out = out.replaceAll(key, () => value);
    return out;
  };
  return familyFor(p.category).map((template, i) => {
    let step = fill(template);
    if (i === 2 && step.trim().length > 600) step = step.replace(/，确认[^。]*。/, '。');
    return step;
  });
}

// ---------------------------------------------------------------- live + radar

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => p.mcap_usd !== null)
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd || byCodeUnit(a.slug, b.slug))
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      mcap_tvl_ratio: p.tvl_usd > 0 ? round4(p.mcap_usd! / p.tvl_usd) : 0,
    }));
}

/** A board row's compact form for data.js. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    is_watchlist: row.is_watchlist,
    score_breakdown: row.score_breakdown,
    farm_steps: row.farm_steps,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot);
  const live = liveRows(snapshot);
  const knownAges = board.map((r) => r.age_days).filter((a): a is number => a !== null);
  const calibration = calibrate(snapshot, medianUpper(knownAges));
  const categoryMultiples: Record<string, CategoryMultiple> = {};
  const categories = new Set<string>();
  for (const p of snapshot.protocols) if (p.category !== null) categories.add(p.category);
  for (const r of board) if (r.category !== null) categories.add(r.category);
  for (const category of [...categories].sort(byCodeUnit)) {
    const entry = calibration.multiples.get(category);
    categoryMultiples[category] =
      entry === undefined
        ? { multiple: round6(Math.min(MODEL.multiple_high, Math.max(MODEL.multiple_low, calibration.global_median))), comparable_n: 0, source: 'global' }
        : { multiple: round6(entry.multiple), comparable_n: entry.comparable_n, source: entry.source };
  }
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    model_formula: MODEL_FORMULA,
    calibration: {
      global_median: round6(calibration.global_median),
      category_multiples: categoryMultiples,
      median_age_days: calibration.median_age_days,
    },
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((r) => !r.is_watchlist).length,
    live_size: live.length,
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

// ---------------------------------------------------------------- checks

/**
 * Why a board is not one the gate will take, or null: the ten assertions of board-spec.md
 * section 7 (all but determinism, which is checked by running the program twice and comparing
 * bytes). The implied-value check recomputes each row at full precision from the snapshot, so
 * the 6-decimal display rounding in score_breakdown cannot mask a scoring error.
 */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  // 1. Row count.
  if (board.length !== EXPECTED_BOARD_ROWS) return `the board holds ${board.length} rows, not ${EXPECTED_BOARD_ROWS}`;
  // 2. Watchlist fully covered.
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  // 3. At least 60 rows outside the watchlist.
  const early = board.filter((r) => !r.is_watchlist).length;
  if (early < 60) return `the board holds only ${early} rows outside the watchlist, fewer than 60`;
  // 4. Slugs legal: in the snapshot, unique, no whitespace.
  const index = bySlug(snapshot.protocols);
  const seen = new Set<string>();
  for (const r of board) {
    if (!index.has(r.slug)) return `${r.slug} is not one of the snapshot's protocols`;
    if (seen.has(r.slug)) return `${r.slug} appears twice on the board`;
    seen.add(r.slug);
    if (r.slug.length === 0 || r.slug.length > 128 || /\s/.test(r.slug)) return `${r.slug} is not a legal slug`;
    if (typeof r.name !== 'string' || r.name.length === 0) return `${r.slug} has no name`;
  }
  // 5. Ranks exactly 1..178, once each.
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  // 6. Monotonic by rank, and the values actually differ.
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  }
  if (new Set(board.map((r) => r.implied_value_usd)).size < 100) return `fewer than 100 distinct implied values: the board ranks nothing`;
  // 7. Value range, and the breakdown recomputes to the row's value at full precision.
  const knownAges = board.map((r) => r.age_days).filter((a): a is number => a !== null);
  const calibration = calibrate(snapshot, medianUpper(knownAges));
  for (const r of board) {
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) {
      return `${r.slug} has implied value ${r.implied_value_usd}`;
    }
    const p = index.get(r.slug)!;
    const recomputed = scoreProtocol(p, snapshot.as_of, calibration);
    if (Math.abs(recomputed.implied - r.implied_value_usd) > 1) {
      return `${r.slug} recomputes to $${recomputed.implied}, not $${r.implied_value_usd}`;
    }
  }
  // 8. Clean split: no token record, no excluded category or name, no above-floor outsider.
  const watchlist = new Set(snapshot.watchlist);
  for (const r of board) {
    if (r.mcap_usd !== null || r.gecko_id !== null || r.symbol !== null) return `${r.slug} records a token and must not be on the board`;
    if (r.category !== null && EXCLUDED_CATEGORIES.has(r.category)) return `${r.slug} is a ${r.category} protocol and must not be on the board`;
    if (WRAPPED_WORD.test(r.name)) return `${r.slug} is named ${r.name}, a wrapped or staked product`;
    if (EXCHANGE_PREFIXES.some((prefix) => r.name.startsWith(prefix))) return `${r.slug} is named ${r.name}, an exchange product`;
    if (VERSIONED.test(r.name)) return `${r.slug} is named ${r.name}, a versioned pool`;
    if (!watchlist.has(r.slug) && r.tvl_usd >= snapshot.floor_usd) return `${r.slug} sits above the floor but outside the watchlist`;
  }
  // 9. Farm steps: 7 each, 20..600 characters trimmed, one Cost and one Time each, no URLs.
  for (const r of board) {
    if (r.farm_steps.length !== 7) return `${r.slug} has ${r.farm_steps.length} farm steps, not 7`;
    for (const s of r.farm_steps) {
      const trimmed = s.trim();
      if (trimmed.length < 20 || trimmed.length > 600) return `${r.slug} has a farm step of ${trimmed.length} characters`;
      if ((s.match(/Cost:/g) ?? []).length !== 1 || (s.match(/Time:/g) ?? []).length !== 1) return `${r.slug} has a farm step without exactly one Cost and one Time`;
      if (s.includes('http://') || s.includes('https://')) return `${r.slug} has a farm step carrying a URL`;
    }
  }
  return null;
}

/**
 * The soft checks of board-spec.md section 7, as log lines (never blocking): a TVL outlier
 * past 500x the board's median TVL, and the counts of growth clamps, estimated ages and
 * unknown growth figures, so a wrong number is noticed instead of silently absorbed.
 */
export function softCheckNotes(board: BoardRow[]): string[] {
  const notes: string[] = [];
  const tvls = board.map((r) => r.tvl_usd).sort((a, b) => a - b);
  const medianTvl = median(tvls);
  const outliers = board.filter((r) => r.tvl_usd > 500 * medianTvl).length;
  notes.push(`TVL over 500x the board median ($${Math.round(medianTvl).toLocaleString('en-US')}): ${outliers} rows`);
  notes.push(`growth clamped to ±50%: ${board.filter((r) => r.change_7d !== null && Math.abs(r.change_7d) > 50).length} rows`);
  notes.push(`age estimated from the board median: ${board.filter((r) => r.score_breakdown.age_estimated).length} rows`);
  notes.push(`growth unknown (change_7d null): ${board.filter((r) => r.score_breakdown.growth_unknown).length} rows`);
  return notes;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
