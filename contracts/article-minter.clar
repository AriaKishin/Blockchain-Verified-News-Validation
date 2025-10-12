(define-constant ERR-NOT-AUTHORIZED u2000)
(define-constant ERR-INVALID-PUBLISHER u2001)
(define-constant ERR-INVALID-HASH u2002)
(define-constant ERR-INVALID-METADATA u2003)
(define-constant ERR-ARTICLE-ALREADY-EXISTS u2004)
(define-constant ERR-ARTICLE-NOT-FOUND u2005)
(define-constant ERR-INVALID-TIMESTAMP u2006)
(define-constant ERR-AUTHORITY-NOT-VERIFIED u2007)
(define-constant ERR-INVALID-MINT-FEE u2008)
(define-constant ERR-MAX-ARTICLES-EXCEEDED u2009)
(define-constant ERR-INVALID-UPDATE-PARAM u2010)
(define-constant ERR-UPDATE-NOT-ALLOWED u2011)
(define-constant ERR-INVALID-CATEGORY u2012)
(define-constant ERR-INVALID-LANGUAGE u2013)
(define-constant ERR-INVALID-STATUS u2014)
(define-constant ERR-TRANSFER-NOT-ALLOWED u2015)
(define-constant ERR-BURN-NOT-ALLOWED u2016)
(define-constant ERR-INVALID-URI u2017)
(define-constant ERR-INVALID-OWNER u2018)
(define-constant ERR-INVALID-TOKEN-ID u2019)
(define-constant ERR-INVALID-AUTHOR u2020)

(define-trait nft-trait
  (
    (transfer (uint principal principal) (response bool uint))
    (get-owner (uint) (response (optional principal) uint))
    (get-last-token-id () (response uint uint))
    (get-token-uri (uint) (response (optional (string-ascii 256)) uint))
  )
)

(define-data-var next-token-id uint u1)
(define-data-var max-articles-per-publisher uint u100)
(define-data-var mint-fee uint u500)
(define-data-var authority-contract (optional principal) none)
(define-data-var contract-owner principal tx-sender)

(define-non-fungible-token article-nft uint)

(define-map articles
  uint
  {
    hash: (string-ascii 64),
    publisher: uint,
    timestamp: uint,
    metadata: (string-utf8 256),
    category: (string-utf8 50),
    language: (string-utf8 20),
    status: bool,
    author: principal
  }
)

(define-map articles-by-hash
  (string-ascii 64)
  uint
)

(define-map article-updates
  uint
  {
    update-hash: (string-ascii 64),
    update-metadata: (string-utf8 256),
    update-timestamp: uint,
    updater: principal
  }
)

(define-map token-uris
  uint
  (string-ascii 256)
)

(define-read-only (get-last-token-id)
  (ok (- (var-get next-token-id) u1))
)

(define-read-only (get-token-uri (token-id uint))
  (ok (map-get? token-uris token-id))
)

(define-read-only (get-owner (token-id uint))
  (ok (nft-get-owner? article-nft token-id))
)

(define-read-only (get-article (id uint))
  (map-get? articles id)
)

(define-read-only (get-article-updates (id uint))
  (map-get? article-updates id)
)

(define-read-only (is-article-registered (hash (string-ascii 64)))
  (is-some (map-get? articles-by-hash hash))
)

(define-private (validate-hash (hash (string-ascii 64)))
  (if (and (> (len hash) u0) (<= (len hash) u64))
    (ok true)
    (err ERR-INVALID-HASH))
)

(define-private (validate-metadata (meta (string-utf8 256)))
  (if (<= (len meta) u256)
    (ok true)
    (err ERR-INVALID-METADATA))
)

(define-private (validate-category (cat (string-utf8 50)))
  (if (or (is-eq cat "news") (is-eq cat "opinion") (is-eq cat "analysis"))
    (ok true)
    (err ERR-INVALID-CATEGORY))
)

(define-private (validate-language (lang (string-utf8 20)))
  (if (or (is-eq lang "en") (is-eq lang "es") (is-eq lang "fr"))
    (ok true)
    (err ERR-INVALID-LANGUAGE))
)

(define-private (validate-timestamp (ts uint))
  (if (>= ts block-height)
    (ok true)
    (err ERR-INVALID-TIMESTAMP))
)

(define-private (validate-uri (uri (string-ascii 256)))
  (if (<= (len uri) u256)
    (ok true)
    (err ERR-INVALID-URI))
)

(define-private (validate-principal (p principal))
  (if (not (is-eq p contract-caller))
    (ok true)
    (err ERR-NOT-AUTHORIZED))
)

(define-public (set-authority-contract (contract-principal principal))
  (begin
    (asserts! (is-eq tx-sender (var-get contract-owner)) (err ERR-NOT-AUTHORIZED))
    (asserts! (is-none (var-get authority-contract)) (err ERR-AUTHORITY-NOT-VERIFIED))
    (var-set authority-contract (some contract-principal))
    (ok true)
  )
)

(define-public (set-max-articles-per-publisher (new-max uint))
  (begin
    (asserts! (is-eq tx-sender (var-get contract-owner)) (err ERR-NOT-AUTHORIZED))
    (asserts! (> new-max u0) (err ERR-INVALID-UPDATE-PARAM))
    (var-set max-articles-per-publisher new-max)
    (ok true)
  )
)

(define-public (set-mint-fee (new-fee uint))
  (begin
    (asserts! (is-eq tx-sender (var-get contract-owner)) (err ERR-NOT-AUTHORIZED))
    (asserts! (>= new-fee u0) (err ERR-INVALID-MINT-FEE))
    (var-set mint-fee new-fee)
    (ok true)
  )
)

(define-public (mint-article
  (publisher uint)
  (content-hash (string-ascii 64))
  (metadata (string-utf8 256))
  (category (string-utf8 50))
  (language (string-utf8 20))
  (author principal)
  (uri (string-ascii 256))
)
  (let (
    (token-id (var-get next-token-id))
    (authority (var-get authority-contract))
  )
    (try! (validate-hash content-hash))
    (try! (validate-metadata metadata))
    (try! (validate-category category))
    (try! (validate-language language))
    (try! (validate-uri uri))
    (asserts! (contract-call? .publisher-registry is-verified publisher) (err ERR-INVALID-PUBLISHER))
    (asserts! (is-none (map-get? articles-by-hash content-hash)) (err ERR-ARTICLE-ALREADY-EXISTS))
    (let ((authority-recipient (unwrap! authority (err ERR-AUTHORITY-NOT-VERIFIED))))
      (try! (stx-transfer? (var-get mint-fee) tx-sender authority-recipient))
    )
    (try! (nft-mint? article-nft token-id tx-sender))
    (map-set articles token-id
      {
        hash: content-hash,
        publisher: publisher,
        timestamp: block-height,
        metadata: metadata,
        category: category,
        language: language,
        status: true,
        author: author
      }
    )
    (map-set articles-by-hash content-hash token-id)
    (map-set token-uris token-id uri)
    (var-set next-token-id (+ token-id u1))
    (print { event: "article-minted", id: token-id })
    (ok token-id)
  )
)

(define-public (update-article
  (token-id uint)
  (update-hash (string-ascii 64))
  (update-metadata (string-utf8 256))
  (update-uri (string-ascii 256))
)
  (let ((article (map-get? articles token-id)))
    (match article
      a
        (begin
          (asserts! (is-eq (nft-get-owner? article-nft token-id) (some tx-sender)) (err ERR-NOT-AUTHORIZED))
          (try! (validate-hash update-hash))
          (try! (validate-metadata update-metadata))
          (try! (validate-uri update-uri))
          (let ((old-hash (get hash a)))
            (if (is-eq old-hash update-hash)
              (ok true)
              (begin
                (map-delete articles-by-hash old-hash)
                (map-set articles-by-hash update-hash token-id)
                (ok true)
              )
            )
          )
          (map-set articles token-id
            {
              hash: update-hash,
              publisher: (get publisher a),
              timestamp: block-height,
              metadata: update-metadata,
              category: (get category a),
              language: (get language a),
              status: (get status a),
              author: (get author a)
            }
          )
          (map-set token-uris token-id update-uri)
          (map-set article-updates token-id
            {
              update-hash: update-hash,
              update-metadata: update-metadata,
              update-timestamp: block-height,
              updater: tx-sender
            }
          )
          (print { event: "article-updated", id: token-id })
          (ok true)
        )
      (err ERR-ARTICLE-NOT-FOUND)
    )
  )
)

(define-public (transfer (token-id uint) (sender principal) (recipient principal))
  (begin
    (asserts! (is-eq tx-sender sender) (err ERR-NOT-AUTHORIZED))
    (asserts! (is-some (nft-get-owner? article-nft token-id)) (err ERR-ARTICLE-NOT-FOUND))
    (nft-transfer? article-nft token-id sender recipient)
  )
)

(define-public (burn-article (token-id uint))
  (let ((owner (nft-get-owner? article-nft token-id)))
    (asserts! (is-eq (unwrap-panic owner) tx-sender) (err ERR-NOT-AUTHORIZED))
    (nft-burn? article-nft token-id tx-sender)
  )
)

(define-read-only (get-article-hash (token-id uint))
  (match (map-get? articles token-id)
    art (some (get hash art))
    none
  )
)

(define-read-only (get-article-count)
  (ok (- (var-get next-token-id) u1))
)

(define-read-only (check-article-existence (hash (string-ascii 64)))
  (ok (is-article-registered hash))
)