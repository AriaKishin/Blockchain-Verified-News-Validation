;; contracts/validator.clar
(define-constant CONTRACT-OWNER tx-sender)

(define-constant ERR-NOT-FOUND u1000)
(define-constant ERR-HASH-MISMATCH u1001)
(define-constant ERR-INVALID-HASH u1002)
(define-constant ERR-ARTICLE-NOT-REGISTERED u1003)
(define-constant ERR-UNAUTHORIZED u1004)
(define-constant ERR-ALREADY-VALIDATED u1005)
(define-constant ERR-INVALID-TIMESTAMP u1006)
(define-constant ERR-INVALID-PROOF-LENGTH u1007)
(define-constant ERR-INVALID-MERKLE-PROOF u1008)

(define-constant HASH-LENGTH u64)

(define-data-var nonce uint u0)

(define-map articles
  uint
  {
    content-hash: (buff 32),
    publisher: principal,
    timestamp: uint,
    revoked: bool,
    metadata-uri: (optional (string-ascii 256))
  }
)

(define-map validation-records
  { article-id: uint, validator: principal }
  {
    is-valid: bool,
    validated-at: uint,
    provided-hash: (buff 32)
  }
)

(define-map merkle-roots
  uint
  (buff 32)
)

(define-read-only (get-article (article-id uint))
  (map-get? articles article-id)
)

(define-read-only (get-validation-record (article-id uint) (validator principal))
  (map-get? validation-records { article-id: article-id, validator: validator })
)

(define-read-only (get-current-merkle-root (article-id uint))
  (map-get? merkle-roots article-id)
)

(define-read-only (validate-hash-format (hash-buff (buff 64)))
  (is-some (as-max-len? hash-buff u32))
)

(define-private (buff-to-hex (input (buff 32)))
  (unwrap-panic (as-max-len? (concat (concat 
    (unwrap-panic (element-at "0123456789abcdef" (unwrap-panic (index-of "0123456789abcdef" (unwrap-panic (element-at input u0))))))
    (unwrap-panic (element-at "0123456789abcdef" (unwrap-panic (index-of "0123456789abcdef" (unwrap-panic (element-at input u1))))))
  ) u64)))
)

(define-public (register-article
    (article-id uint)
    (content-hash (buff 32))
    (metadata-uri (optional (string-ascii 256))))
  (let (
    (existing (map-get? articles article-id))
  )
    (asserts! (is-eq tx-sender CONTRACT-OWNER) (err ERR-UNAUTHORIZED))
    (asserts! (is-none existing) (err ERR-ALREADY-VALIDATED))
    (map-set articles article-id
      {
        content-hash: content-hash,
        publisher: tx-sender,
        timestamp: block-height,
        revoked: false,
        metadata-uri: metadata-uri
      }
    )
    (print { event: "article-registered", article-id: article-id, hash: content-hash })
    (ok true)
  )
)

(define-public (revoke-article (article-id uint))
  (let ((article (unwrap! (map-get? articles article-id) (err ERR-NOT-FOUND))))
    (asserts! (or (is-eq tx-sender CONTRACT-OWNER) (is-eq tx-sender (get publisher article))) (err ERR-UNAUTHORIZED))
    (map-set articles article-id (merge article { revoked: true }))
    (print { event: "article-revoked", article-id: article-id })
    (ok true)
  )
)

(define-public (validate-article-basic
    (article-id uint)
    (provided-hash (buff 32)))
  (let (
    (article (unwrap! (map-get? articles article-id) (err ERR-ARTICLE-NOT-REGISTERED)))
    (already-validated (map-get? validation-records { article-id: article-id, validator: tx-sender }))
  )
    (asserts! (not (get revoked article)) (err ERR-NOT-FOUND))
    (asserts! (is-none already-validated) (err ERR-ALREADY-VALIDATED))
    (let ((is-match (is-eq provided-hash (get content-hash article))))
      (map-set validation-records
        { article-id: article-id, validator: tx-sender }
        {
          is-valid: is-match,
          validated-at: block-height,
          provided-hash: provided-hash
        }
      )
      (print {
        event: "validation-result",
        article-id: article-id,
        validator: tx-sender,
        valid: is-match,
        timestamp: block-height
      })
      (ok { valid: is-match, on-chain-hash: (get content-hash article) })
    )
  )
)

(define-public (validate-article-with-proof
    (article-id uint)
    (provided-hash (buff 32))
    (proof-hashes (list 20 (buff 32)))
    (proof-indexes (list 20 uint)))
  (let (
    (article (unwrap! (map-get? articles article-id) (err ERR-ARTICLE-NOT-REGISTERED)))
    (current-root (map-get? merkle-roots article-id))
  )
    (asserts! (not (get revoked article)) (err ERR-NOT-FOUND))
    (asserts! (and (is-some current-root) (> (len proof-hashes) u0)) (err ERR-INVALID-MERKLE-PROOF))
    (let (
      (computed-root (fold merge-proof-step
        (zip proof-hashes proof-indexes)
        provided-hash))
    )
      (asserts! (is-eq computed-root (unwrap-panic current-root)) (err ERR-INVALID-MERKLE-PROOF))
      (ok {
        valid: true,
        verified-via: "merkle-proof",
        root-matched: true
      })
    )
  )
)

(define-private (merge-proof-step (pair { hash: (buff 32), index: uint }) (current (buff 32)))
  (let ((hash (get hash pair)) (index (get index pair)))
    (if (is-eq (mod index u2) u0)
      (sha256 (concat current hash))
      (sha256 (concat hash current))
    )
  )
)

(define-public (update-merkle-root (article-id uint) (new-root (buff 32)))
  (let ((article (unwrap! (map-get? articles article-id) (err ERR-NOT-FOUND))))
    (asserts! (is-eq tx-sender (get publisher article)) (err ERR-UNAUTHORIZED))
    (map-set merkle-roots article-id new-root)
    (print { event: "merkle-root-updated", article-id: article-id, root: new-root })
    (ok true)
  )
)

(define-public (batch-register-articles
    (entries (list 50 { id: uint, hash: (buff 32), uri: (optional (string-ascii 256)) })))
  (begin
    (asserts! (is-eq tx-sender CONTRACT-OWNER) (err ERR-UNAUTHORIZED))
    (fold register-batch-entry entries (ok u0))
  )
)

(define-private (register-batch-entry
    (entry { id: uint, hash: (buff 32), uri: (optional (string-ascii 256)) })
    (prev (response uint uint)))
  (match prev
    ok-value
      (begin
        (map-set articles (get id entry)
          {
            content-hash: (get hash entry),
            publisher: tx-sender,
            timestamp: block-height,
            revoked: false,
            metadata-uri: (get uri entry)
          }
        )
        (ok (+ ok-value u1))
      )
    err-value (err err-value)
  )
)

(define-read-only (is-article-revoked (article-id uint))
  (match (map-get? articles article-id)
    article (ok (get revoked article))
    (err ERR-NOT-FOUND)
  )
)

(define-read-only (get-validator-count-for-article (article-id uint))
  (let ((article (map-get? articles article-id)))
    (if (is-some article)
      (ok (fold count-validation
        (map (lambda (v) (get validator v)) (filter is-validator-for-article (map-get-all validation-records)))
        u0))
      (err ERR-NOT-FOUND)
    )
  )
)

(define-read-only (get-total-validated-articles)
  (ok (var-get nonce))
)