import { describe, it, expect, beforeEach } from "vitest";
import { ClarityValue, uintCV, stringAsciiCV, stringUtf8CV, principalCV } from "@stacks/transactions";

const ERR_NOT_AUTHORIZED = 2000;
const ERR_INVALID_PUBLISHER = 2001;
const ERR_INVALID_HASH = 2002;
const ERR_INVALID_METADATA = 2003;
const ERR_ARTICLE_ALREADY_EXISTS = 2004;
const ERR_ARTICLE_NOT_FOUND = 2005;
const ERR_AUTHORITY_NOT_VERIFIED = 2007;
const ERR_INVALID_MINT_FEE = 2008;
const ERR_INVALID_UPDATE_PARAM = 2010;
const ERR_INVALID_CATEGORY = 2012;
const ERR_INVALID_LANGUAGE = 2013;
const ERR_INVALID_URI = 2017;

interface Article {
  hash: string;
  publisher: number;
  timestamp: number;
  metadata: string;
  category: string;
  language: string;
  status: boolean;
  author: string;
}

interface ArticleUpdate {
  updateHash: string;
  updateMetadata: string;
  updateTimestamp: number;
  updater: string;
}

interface Result<T> {
  ok: boolean;
  value: T;
}

class ArticleMinterMock {
  state: {
    nextTokenId: number;
    maxArticlesPerPublisher: number;
    mintFee: number;
    authorityContract: string | null;
    contractOwner: string;
    articles: Map<number, Article>;
    articleUpdates: Map<number, ArticleUpdate>;
    articlesByHash: Map<string, number>;
    tokenUris: Map<number, string>;
    nftOwners: Map<number, string>;
  } = {
    nextTokenId: 1,
    maxArticlesPerPublisher: 100,
    mintFee: 500,
    authorityContract: null,
    contractOwner: "ST1TEST",
    articles: new Map(),
    articleUpdates: new Map(),
    articlesByHash: new Map(),
    tokenUris: new Map(),
    nftOwners: new Map(),
  };
  blockHeight: number = 0;
  caller: string = "ST1TEST";
  stxTransfers: Array<{ amount: number; from: string; to: string | null }> = [];

  constructor() {
    this.reset();
  }

  reset() {
    this.state = {
      nextTokenId: 1,
      maxArticlesPerPublisher: 100,
      mintFee: 500,
      authorityContract: null,
      contractOwner: "ST1TEST",
      articles: new Map(),
      articleUpdates: new Map(),
      articlesByHash: new Map(),
      tokenUris: new Map(),
      nftOwners: new Map(),
    };
    this.blockHeight = 0;
    this.caller = "ST1TEST";
    this.stxTransfers = [];
  }

  isVerifiedPublisher(publisher: number): Result<boolean> {
    return { ok: true, value: true };
  }

  setAuthorityContract(contractPrincipal: string): Result<boolean> {
    if (this.caller !== this.state.contractOwner) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (this.state.authorityContract !== null) return { ok: false, value: ERR_AUTHORITY_NOT_VERIFIED };
    this.state.authorityContract = contractPrincipal;
    return { ok: true, value: true };
  }

  setMintFee(newFee: number): Result<boolean> {
    if (this.caller !== this.state.contractOwner) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (newFee < 0) return { ok: false, value: ERR_INVALID_MINT_FEE };
    this.state.mintFee = newFee;
    return { ok: true, value: true };
  }

  mintArticle(
    publisher: number,
    contentHash: string,
    metadata: string,
    category: string,
    language: string,
    author: string,
    uri: string
  ): Result<number> {
    if (contentHash.length === 0 || contentHash.length > 64) return { ok: false, value: ERR_INVALID_HASH };
    if (metadata.length > 256) return { ok: false, value: ERR_INVALID_METADATA };
    if (!["news", "opinion", "analysis"].includes(category)) return { ok: false, value: ERR_INVALID_CATEGORY };
    if (!["en", "es", "fr"].includes(language)) return { ok: false, value: ERR_INVALID_LANGUAGE };
    if (uri.length > 256) return { ok: false, value: ERR_INVALID_URI };
    if (!this.isVerifiedPublisher(publisher).value) return { ok: false, value: ERR_INVALID_PUBLISHER };
    if (this.state.articlesByHash.has(contentHash)) return { ok: false, value: ERR_ARTICLE_ALREADY_EXISTS };
    if (!this.state.authorityContract) return { ok: false, value: ERR_AUTHORITY_NOT_VERIFIED };
    this.stxTransfers.push({ amount: this.state.mintFee, from: this.caller, to: this.state.authorityContract });
    const id = this.state.nextTokenId;
    const article: Article = {
      hash: contentHash,
      publisher,
      timestamp: this.blockHeight,
      metadata,
      category,
      language,
      status: true,
      author,
    };
    this.state.articles.set(id, article);
    this.state.articlesByHash.set(contentHash, id);
    this.state.tokenUris.set(id, uri);
    this.state.nftOwners.set(id, this.caller);
    this.state.nextTokenId++;
    return { ok: true, value: id };
  }

  getArticle(id: number): Article | null {
    return this.state.articles.get(id) || null;
  }

  updateArticle(id: number, updateHash: string, updateMetadata: string, updateUri: string): Result<boolean> {
    const article = this.state.articles.get(id);
    if (!article) return { ok: false, value: ERR_ARTICLE_NOT_FOUND };
    if (this.state.nftOwners.get(id) !== this.caller) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (updateHash.length === 0 || updateHash.length > 64) return { ok: false, value: ERR_INVALID_HASH };
    if (updateMetadata.length > 256) return { ok: false, value: ERR_INVALID_METADATA };
    if (updateUri.length > 256) return { ok: false, value: ERR_INVALID_URI };
    if (this.state.articlesByHash.has(updateHash) && this.state.articlesByHash.get(updateHash) !== id) {
      return { ok: false, value: ERR_ARTICLE_ALREADY_EXISTS };
    }
    const updated: Article = {
      ...article,
      hash: updateHash,
      metadata: updateMetadata,
      timestamp: this.blockHeight,
    };
    this.state.articles.set(id, updated);
    this.state.articlesByHash.delete(article.hash);
    this.state.articlesByHash.set(updateHash, id);
    this.state.tokenUris.set(id, updateUri);
    this.state.articleUpdates.set(id, {
      updateHash,
      updateMetadata,
      updateTimestamp: this.blockHeight,
      updater: this.caller,
    });
    return { ok: true, value: true };
  }

  transfer(tokenId: number, sender: string, recipient: string): Result<boolean> {
    if (this.caller !== sender) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (!this.state.nftOwners.has(tokenId)) return { ok: false, value: ERR_ARTICLE_NOT_FOUND };
    this.state.nftOwners.set(tokenId, recipient);
    return { ok: true, value: true };
  }

  burnArticle(tokenId: number): Result<boolean> {
    if (!this.state.nftOwners.has(tokenId) || this.state.nftOwners.get(tokenId) !== this.caller) {
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    }
    this.state.nftOwners.delete(tokenId);
    this.state.articles.delete(tokenId);
    return { ok: true, value: true };
  }

  getArticleHash(tokenId: number): string | null {
    return this.state.articles.get(tokenId)?.hash || null;
  }

  getArticleCount(): Result<number> {
    return { ok: true, value: this.state.nextTokenId - 1 };
  }

  checkArticleExistence(hash: string): Result<boolean> {
    return { ok: true, value: this.state.articlesByHash.has(hash) };
  }

  getLastTokenId(): Result<number> {
    return { ok: true, value: this.state.nextTokenId - 1 };
  }

  getTokenUri(tokenId: number): Result<string | null> {
    return { ok: true, value: this.state.tokenUris.get(tokenId) || null };
  }

  getOwner(tokenId: number): Result<string | null> {
    return { ok: true, value: this.state.nftOwners.get(tokenId) || null };
  }
}

describe("ArticleMinter", () => {
  let contract: ArticleMinterMock;

  beforeEach(() => {
    contract = new ArticleMinterMock();
    contract.reset();
  });

  it("mints an article successfully", () => {
    contract.setAuthorityContract("ST2TEST");
    const result = contract.mintArticle(
      1,
      "hash123",
      "meta data",
      "news",
      "en",
      "ST1AUTHOR",
      "uri://example"
    );
    expect(result.ok).toBe(true);
    expect(result.value).toBe(1);
    const article = contract.getArticle(1);
    expect(article?.hash).toBe("hash123");
    expect(article?.publisher).toBe(1);
    expect(article?.metadata).toBe("meta data");
    expect(article?.category).toBe("news");
    expect(article?.language).toBe("en");
    expect(article?.author).toBe("ST1AUTHOR");
    expect(contract.state.tokenUris.get(1)).toBe("uri://example");
    expect(contract.stxTransfers).toEqual([{ amount: 500, from: "ST1TEST", to: "ST2TEST" }]);
  });

  it("rejects duplicate article hashes", () => {
    contract.setAuthorityContract("ST2TEST");
    contract.mintArticle(
      1,
      "hash123",
      "meta data",
      "news",
      "en",
      "ST1AUTHOR",
      "uri://example"
    );
    const result = contract.mintArticle(
      2,
      "hash123",
      "new meta",
      "opinion",
      "es",
      "ST2AUTHOR",
      "uri://new"
    );
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_ARTICLE_ALREADY_EXISTS);
  });

  it("rejects mint without authority contract", () => {
    const result = contract.mintArticle(
      1,
      "hash123",
      "meta data",
      "news",
      "en",
      "ST1AUTHOR",
      "uri://example"
    );
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_AUTHORITY_NOT_VERIFIED);
  });

  it("rejects invalid hash", () => {
    contract.setAuthorityContract("ST2TEST");
    const result = contract.mintArticle(
      1,
      "",
      "meta data",
      "news",
      "en",
      "ST1AUTHOR",
      "uri://example"
    );
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_HASH);
  });

  it("rejects invalid category", () => {
    contract.setAuthorityContract("ST2TEST");
    const result = contract.mintArticle(
      1,
      "hash123",
      "meta data",
      "invalid",
      "en",
      "ST1AUTHOR",
      "uri://example"
    );
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_CATEGORY);
  });

  it("updates an article successfully", () => {
    contract.setAuthorityContract("ST2TEST");
    contract.mintArticle(
      1,
      "oldhash",
      "old meta",
      "news",
      "en",
      "ST1AUTHOR",
      "olduri://"
    );
    const result = contract.updateArticle(1, "newhash", "new meta", "newuri://");
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    const article = contract.getArticle(1);
    expect(article?.hash).toBe("newhash");
    expect(article?.metadata).toBe("new meta");
    expect(contract.state.tokenUris.get(1)).toBe("newuri://");
    const update = contract.state.articleUpdates.get(1);
    expect(update?.updateHash).toBe("newhash");
    expect(update?.updateMetadata).toBe("new meta");
    expect(update?.updater).toBe("ST1TEST");
  });

  it("rejects update for non-existent article", () => {
    contract.setAuthorityContract("ST2TEST");
    const result = contract.updateArticle(99, "newhash", "new meta", "newuri://");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_ARTICLE_NOT_FOUND);
  });

  it("rejects update by non-owner", () => {
    contract.setAuthorityContract("ST2TEST");
    contract.mintArticle(
      1,
      "hash123",
      "meta data",
      "news",
      "en",
      "ST1AUTHOR",
      "uri://example"
    );
    contract.caller = "ST3FAKE";
    const result = contract.updateArticle(1, "newhash", "new meta", "newuri://");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_AUTHORIZED);
  });

  it("sets mint fee successfully", () => {
    contract.setAuthorityContract("ST2TEST");
    const result = contract.setMintFee(1000);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    expect(contract.state.mintFee).toBe(1000);
    contract.mintArticle(
      1,
      "hash123",
      "meta data",
      "news",
      "en",
      "ST1AUTHOR",
      "uri://example"
    );
    expect(contract.stxTransfers).toEqual([{ amount: 1000, from: "ST1TEST", to: "ST2TEST" }]);
  });

  it("rejects mint fee change by non-owner", () => {
    contract.caller = "ST3FAKE";
    const result = contract.setMintFee(1000);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_AUTHORIZED);
  });

  it("returns correct article count", () => {
    contract.setAuthorityContract("ST2TEST");
    contract.mintArticle(
      1,
      "hash1",
      "meta1",
      "news",
      "en",
      "ST1AUTHOR",
      "uri1://"
    );
    contract.mintArticle(
      2,
      "hash2",
      "meta2",
      "opinion",
      "es",
      "ST2AUTHOR",
      "uri2://"
    );
    const result = contract.getArticleCount();
    expect(result.ok).toBe(true);
    expect(result.value).toBe(2);
  });

  it("checks article existence correctly", () => {
    contract.setAuthorityContract("ST2TEST");
    contract.mintArticle(
      1,
      "hash123",
      "meta data",
      "news",
      "en",
      "ST1AUTHOR",
      "uri://example"
    );
    const result = contract.checkArticleExistence("hash123");
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    const result2 = contract.checkArticleExistence("nonexistent");
    expect(result2.ok).toBe(true);
    expect(result2.value).toBe(false);
  });

  it("transfers article successfully", () => {
    contract.setAuthorityContract("ST2TEST");
    contract.mintArticle(
      1,
      "hash123",
      "meta data",
      "news",
      "en",
      "ST1AUTHOR",
      "uri://example"
    );
    const result = contract.transfer(1, "ST1TEST", "ST4NEW");
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    expect(contract.state.nftOwners.get(1)).toBe("ST4NEW");
  });

  it("rejects transfer by non-sender", () => {
    contract.setAuthorityContract("ST2TEST");
    contract.mintArticle(
      1,
      "hash123",
      "meta data",
      "news",
      "en",
      "ST1AUTHOR",
      "uri://example"
    );
    contract.caller = "ST3FAKE";
    const result = contract.transfer(1, "ST1TEST", "ST4NEW");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_AUTHORIZED);
  });

  it("burns article successfully", () => {
    contract.setAuthorityContract("ST2TEST");
    contract.mintArticle(
      1,
      "hash123",
      "meta data",
      "news",
      "en",
      "ST1AUTHOR",
      "uri://example"
    );
    const result = contract.burnArticle(1);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    expect(contract.state.nftOwners.has(1)).toBe(false);
    expect(contract.state.articles.has(1)).toBe(false);
  });

  it("rejects burn by non-owner", () => {
    contract.setAuthorityContract("ST2TEST");
    contract.mintArticle(
      1,
      "hash123",
      "meta data",
      "news",
      "en",
      "ST1AUTHOR",
      "uri://example"
    );
    contract.caller = "ST3FAKE";
    const result = contract.burnArticle(1);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_AUTHORIZED);
  });

  it("gets article hash correctly", () => {
    contract.setAuthorityContract("ST2TEST");
    contract.mintArticle(
      1,
      "hash123",
      "meta data",
      "news",
      "en",
      "ST1AUTHOR",
      "uri://example"
    );
    const hash = contract.getArticleHash(1);
    expect(hash).toBe("hash123");
  });

  it("gets last token id correctly", () => {
    contract.setAuthorityContract("ST2TEST");
    contract.mintArticle(
      1,
      "hash1",
      "meta1",
      "news",
      "en",
      "ST1AUTHOR",
      "uri1://"
    );
    const result = contract.getLastTokenId();
    expect(result.ok).toBe(true);
    expect(result.value).toBe(1);
  });

  it("gets token uri correctly", () => {
    contract.setAuthorityContract("ST2TEST");
    contract.mintArticle(
      1,
      "hash123",
      "meta data",
      "news",
      "en",
      "ST1AUTHOR",
      "uri://example"
    );
    const result = contract.getTokenUri(1);
    expect(result.ok).toBe(true);
    expect(result.value).toBe("uri://example");
  });

  it("gets owner correctly", () => {
    contract.setAuthorityContract("ST2TEST");
    contract.mintArticle(
      1,
      "hash123",
      "meta data",
      "news",
      "en",
      "ST1AUTHOR",
      "uri://example"
    );
    const result = contract.getOwner(1);
    expect(result.ok).toBe(true);
    expect(result.value).toBe("ST1TEST");
  });
});