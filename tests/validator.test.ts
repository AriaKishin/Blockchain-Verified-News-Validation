// tests/validator.test.ts
import { describe, it, expect, beforeEach } from "vitest";

type Buff32 = Uint8Array;
type Principal = string;

interface Article {
  "content-hash": Buff32;
  publisher: Principal;
  timestamp: number;
  revoked: boolean;
  "metadata-uri"?: string;
}

interface ValidationRecord {
  "is-valid": boolean;
  "validated-at": number;
  "provided-hash": Buff32;
}

interface ValidatorMock {
  state: {
    articles: Map<number, Article>;
    validationRecords: Map<string, ValidationRecord>;
    merkleRoots: Map<number, Buff32>;
    owner: Principal;
    blockHeight: number;
  };
  prints: any[];
  caller: Principal;
}

const ERR_NOT_FOUND = 1000;
const ERR_HASH_MISMATCH = 1001;
const ERR_ARTICLE_NOT_REGISTERED = 1003;
const ERR_UNAUTHORIZED = 1004;
const ERR_ALREADY_VALIDATED = 1005;

const mockBuff32 = (hex: string): Buff32 => {
  const buf = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    buf[i] = parseInt(hex.substr(i * 2, 2), 16);
  }
  return buf;
};

const buffEqual = (a: Buff32, b: Buff32): boolean => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

class ValidatorContractMock implements ValidatorMock {
  state = {
    articles: new Map<number, Article>(),
    validationRecords: new Map<string, ValidationRecord>(),
    merkleRoots: new Map<number, Buff32>(),
    owner: "ST-OWNER",
    blockHeight: 100,
  };
  prints: any[] = [];
  caller = "ST-OWNER";

  constructor() {
    this.reset();
  }

  reset() {
    this.state = {
      articles: new Map(),
      validationRecords: new Map(),
      merkleRoots: new Map(),
      owner: "ST-OWNER",
      blockHeight: 100,
    };
    this.prints = [];
    this.caller = "ST-OWNER";
  }

  registerArticle(articleId: number, contentHashHex: string, metadataUri?: string) {
    if (this.caller !== this.state.owner) return { ok: false, value: ERR_UNAUTHORIZED };
    if (this.state.articles.has(articleId)) return { ok: false, value: ERR_ALREADY_VALIDATED };

    const hash = mockBuff32(contentHashHex.padEnd(64, "0"));
    this.state.articles.set(articleId, {
      "content-hash": hash,
      publisher: this.caller,
      timestamp: this.state.blockHeight,
      revoked: false,
      "metadata-uri": metadataUri,
    });
    this.prints.push({ event: "article-registered", articleId, hash });
    return { ok: true, value: true };
  }

  validateArticleBasic(articleId: number, providedHashHex: string) {
    const article = this.state.articles.get(articleId);
    if (!article) return { ok: false, value: ERR_ARTICLE_NOT_REGISTERED };
    if (article.revoked) return { ok: false, value: ERR_NOT_FOUND };

    const key = `${articleId}-${this.caller}`;
    if (this.state.validationRecords.has(key)) return { ok: false, value: ERR_ALREADY_VALIDATED };

    const providedHash = mockBuff32(providedHashHex.padEnd(64, "0"));
    const isMatch = buffEqual(providedHash, article["content-hash"]);

    this.state.validationRecords.set(key, {
      "is-valid": isMatch,
      "validated-at": this.state.blockHeight,
      "provided-hash": providedHash,
    });

    this.prints.push({
      event: "validation-result",
      articleId,
      validator: this.caller,
      valid: isMatch,
      timestamp: this.state.blockHeight,
    });

    return {
      ok: true,
      value: { valid: isMatch, "on-chain-hash": article["content-hash"] },
    };
  }

  revokeArticle(articleId: number) {
    const article = this.state.articles.get(articleId);
    if (!article) return { ok: false, value: ERR_NOT_FOUND };
    if (this.caller !== this.state.owner && this.caller !== article.publisher)
      return { ok: false, value: ERR_UNAUTHORIZED };

    article.revoked = true;
    this.state.articles.set(articleId, article);
    this.prints.push({ event: "article-revoked", articleId });
    return { ok: true, value: true };
  }

  getArticle(articleId: number): Article | null {
    const article = this.state.articles.get(articleId);
    return article && !article.revoked ? article : null;
  }

  getValidationRecord(articleId: number, validator: Principal): ValidationRecord | null {
    return this.state.validationRecords.get(`${articleId}-${validator}`) || null;
  }
}

describe("TruthScan Validator Contract", () => {
  let contract: ValidatorContractMock;

  const HASH_A = "a".repeat(64);
  const HASH_B = "b".repeat(64);
  const HASH_C = "c".repeat(64);

  beforeEach(() => {
    contract = new ValidatorContractMock();
    contract.reset();
  });

  it("registers article successfully by owner", () => {
    const result = contract.registerArticle(1, HASH_A, "ipfs://abc123");
    expect(result.ok).toBe(true);
    expect(contract.getArticle(1)).not.toBeNull();
    expect(contract.getArticle(1)?.["content-hash"]).toBeDefined();
  });

  it("rejects registration from non-owner", () => {
    contract.caller = "ST-MALICIOUS";
    const result = contract.registerArticle(2, HASH_B);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_UNAUTHORIZED);
  });

  it("prevents double registration of same article ID", () => {
    contract.registerArticle(3, HASH_A);
    const result = contract.registerArticle(3, HASH_B);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_ALREADY_VALIDATED);
  });

  it("validates correct hash successfully", () => {
    contract.registerArticle(10, HASH_A);
    const result = contract.validateArticleBasic(10, HASH_A);
    expect(result.ok).toBe(true);
    expect(result.value.valid).toBe(true);
  });

  it("rejects tampered hash", () => {
    contract.registerArticle(11, HASH_A);
    const result = contract.validateArticleBasic(11, HASH_B);
    expect(result.ok).toBe(true);
    expect(result.value.valid).toBe(false);
  });

  it("prevents double validation by same user", () => {
    contract.registerArticle(12, HASH_A);
    contract.validateArticleBasic(12, HASH_A);
    const result = contract.validateArticleBasic(12, HASH_A);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_ALREADY_VALIDATED);
  });

  it("allows different users to validate same article", () => {
    contract.registerArticle(13, HASH_A);
    contract.validateArticleBasic(13, HASH_A);

    contract.caller = "ST-USER2";
    const result = contract.validateArticleBasic(13, HASH_A);
    expect(result.ok).toBe(true);
    expect(result.value.valid).toBe(true);
  });

  it("blocks validation after article revocation", () => {
    contract.registerArticle(14, HASH_A);
    contract.revokeArticle(14);
    const result = contract.validateArticleBasic(14, HASH_A);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_FOUND);
  });

  it("emits correct print events on registration and validation", () => {
    contract.registerArticle(20, HASH_C);
    contract.validateArticleBasic(20, HASH_C);

    expect(contract.prints).toContainEqual({
      event: "article-registered",
      articleId: 20,
      hash: expect.any(Uint8Array),
    });
    expect(contract.prints).toContainEqual({
      event: "validation-result",
      articleId: 20,
      validator: "ST-OWNER",
      valid: true,
      timestamp: 100,
    });
  });

  it("retrieves validation record correctly", () => {
    contract.registerArticle(30, HASH_A);
    contract.validateArticleBasic(30, HASH_A);

    const record = contract.getValidationRecord(30, "ST-OWNER");
    expect(record).not.toBeNull();
    expect(record?.["is-valid"]).toBe(true);
    expect(record?.["provided-hash"]).toBeDefined();
  });
});