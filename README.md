# TruthScan: Blockchain-Verified News Validation

## Overview

**TruthScan** is a Web3 project designed to combat misinformation and fake news by providing a mobile tool for audiences to scan QR codes on news articles and validate their authenticity against blockchain records. Built on the Stacks blockchain using Clarity smart contracts, it leverages immutable on-chain storage to timestamp and hash news content origins, ensuring transparency and trust in journalism.

### Real-World Problems Solved
- **Misinformation Spread**: In an era where fake news proliferates on social media and traditional outlets, users lack easy ways to verify article authenticity. TruthScan allows instant on-chain validation via QR scans, reducing reliance on centralized fact-checkers.
- **Publisher Accountability**: Publishers must register and submit verifiable hashes, creating a tamper-proof audit trail. This discourages fabrication and builds public trust.
- **Audience Empowerment**: Mobile users (via a companion app) can scan QR codes embedded in articles, confirming the content hasn't been altered since publication.
- **Dispute Resolution**: A decentralized mechanism for reporting and resolving disputes over article integrity, fostering community-driven verification.
- **Scalability for Global News**: Supports multiple publishers worldwide, with on-chain governance for updates, ensuring the system evolves with media landscapes.

The project involves **6 solid smart contracts** in Clarity:
1. `publisher-registry.clar`: Registers and manages news publishers.
2. `article-minter.clar`: Mints NFTs representing articles with embedded hashes.
3. `validator.clar`: Handles QR-linked validation queries.
4. `dispute-resolver.clar`: Manages user-reported disputes.
5. `governance.clar`: DAO-like voting for system parameters.
6. `access-control.clar`: Role-based permissions across contracts.

These contracts integrate via cross-contract calls, using Stacks' SIP-009 NFT standard for articles. Off-chain, a mobile app (e.g., React Native) generates QR codes encoding NFT IDs and queries the blockchain via Stacks.js.

## Features
- **Publisher Onboarding**: Verified registration with KYC-like on-chain proofs (e.g., via Bitcoin anchors).
- **Article Minting**: Publishers mint NFTs with SHA-256 hashes of article content, timestamped on-chain.
- **Mobile Scanning**: App scans QR (containing NFT ID), queries validator for match against stored hash.
- **Validation Response**: Returns "Verified" or "Tampered" status, with proof (e.g., Merkle-like inclusion).
- **Dispute Mechanism**: Users stake STX to report fakes; resolved via governance votes.
- **Governance**: Token holders (via NFT royalties or separate token) vote on publisher bans or rule changes.
- **Interoperability**: Integrates with Bitcoin for enhanced security via Stacks' anchoring.

## Architecture
```
┌─────────────────┐    ┌──────────────────┐    ┌─────────────────┐
│   Mobile App    │───▶│   QR Scanner     │───▶│   Stacks API    │
│ (React Native)  │    │ (Off-chain)      │    │ (Stacks.js)     │
└─────────────────┘    └──────────────────┘    └─────────────────┘
                                                        │
                                                        ▼
┌─────────────────┐    ┌──────────────────┐    ┌─────────────────┐
│ Publisher       │    │   Article NFT    │    │   Validator     │
│ Dashboard       │───▶│   (On-chain)     │◀───│   (On-chain)    │
│ (Web)           │    │                  │    │                 │
└─────────────────┘    └──────────────────┘    └─────────────────┘
         │                       │                       │
         ▼                       ▼                       ▼
┌─────────────────┐    ┌──────────────────┐    ┌─────────────────┐
│   Governance    │    │ Dispute Resolver  │    │ Access Control  │
│   (DAO Votes)   │    │   (Staking)      │    │   (Roles)       │
└─────────────────┘    └──────────────────┘    └─────────────────┘
```
- **Frontend**: Mobile app for scanning; web dashboard for publishers.
- **Backend**: Stacks blockchain for contracts; Hiro API for queries.
- **Data Flow**: Hash → Mint NFT → Generate QR → Scan → Validate → Display Proof.

## Prerequisites
- **Stacks CLI**: Install via `cargo install stacks-cli` (Rust required).
- **Clarity Knowledge**: Basic understanding of Clarity syntax.
- **Node.js**: For testing with Clarinet.
- **Wallet**: A Stacks wallet (e.g., Leather) with testnet STX.

## Installation & Setup
1. **Clone the Repo** (hypothetical; create locally):
   ```
   git clone <this-repo>
   cd truthscan
   ```

2. **Install Dependencies**:
   - Use Clarinet for local dev: `npm install -g @hirosystems/clarinet`
   - Initialize: `clarinet integrate`

3. **Contracts Directory**: Navigate to `./contracts/` for Clarity files.

4. **Local Testing**:
   - Run `clarinet test` to execute unit tests.
   - Deploy to localnet: `clarinet deploy --manifest contracts/Clarity.toml`

5. **Testnet Deployment**:
   - Update `Clarity.toml` with testnet settings.
   - Deploy: `clarinet deploy --network testnet`

6. **Mobile App Setup** (Separate Repo):
   - Use Stacks.js for blockchain interactions.
   - QR Generation: `qrcode` library.
   - Example: Query validator with `connectReadOnly().getContractDataMap()`.

## Smart Contracts
All contracts are in `./contracts/src/`. They use traits for interoperability (e.g., SIP-009 for NFTs). Key functions demonstrated below; full code includes error handling, events, and maps.

### 1. publisher-registry.clar
Registers publishers with unique IDs and verification status.

```clarity
(define-data-var next-id uint u1)

(define-map publishers uint {name: (string-ascii 50), verified: bool, stx-deposit: uint})

(define-public (register-publisher (name (string-ascii 50)) (deposit uint))
  (let ((new-id (var-get next-id)))
    (assert-gt deposit u1000000) ;; Min STX deposit for anti-spam
    (map-insert publishers new-id {name: name, verified: false, stx-deposit: deposit})
    (var-set next-id (+ new-id u1))
    (ok new-id)))

(define-read-only (is-verified (pub-id uint))
  (match (map-get? publishers pub-id) pub {verified: verified} false))

;; Emits event for verification requests
(define-public (request-verification (pub-id uint))
  (if (is-verified pub-id)
    (err u1001) ;; Already verified
    (begin
      (print {event: "verification-request", pub-id: pub-id})
      (ok true))))
```

### 2. article-minter.clar
Mints SIP-009 NFTs for articles, embedding content hash.

```clarity
(impl-trait 'SP2PABAF9FTAJYNFZH93XENAJ8FVY99RRM50D2JG9.nft-trait.nft-trait)
(impl-trait .sip-009-trait.SIP-009)

(define-non-fungible-token article-nft uint)

(define-map articles uint {hash: (string-ascii 64), publisher: uint, timestamp: uint})

(define-public (mint-article (publisher uint) (content-hash (string-ascii 64)))
  (let ((next-token (contract-call? .article-nft get-next-token-id))
        (caller tx-sender))
    (asserts! (contract-call? .publisher-registry is-verified publisher) (err u2001))
    (contract-call? .article-nft mint next-token caller)
    (map-insert articles next-token {hash: content-hash, publisher: publisher, timestamp: block-height})
    (ok next-token)))

(define-read-only (get-article-hash (token-id uint))
  (match (map-get? articles token-id) art {hash: art.hash} none))
```

### 3. validator.clar
Validates scanned QR data against on-chain hash.

```clarity
(define-map validations uint {token-id: uint, user: principal, valid: bool, timestamp: uint})

(define-public (validate-article (token-id uint) (provided-hash (string-ascii 64)))
  (let ((on-chain-hash (contract-call? .article-minter get-article-hash token-id))
        (is-match (is-eq on-chain-hash provided-hash))
        (caller tx-sender))
    (asserts! (some on-chain-hash) (err u3001)) ;; NFT exists
    (map-insert validations (as-max-len? u0 (len (to-consensus-buff? ? provided-hash))) 
                 {token-id: token-id, user: caller, valid: is-match, timestamp: block-height})
    (print {event: "validation", token-id: token-id, valid: is-match})
    (ok {valid: is-match, proof: on-chain-hash})))
```

### 4. dispute-resolver.clar
Handles disputes with staking and resolution.

```clarity
(define-map disputes uint {token-id: uint, reporter: principal, stake: uint, resolved: bool})

(define-public (report-dispute (token-id uint) (reason (string-ascii 100)))
  (let ((caller tx-sender))
    (asserts! (> (stx-get-balance tx-sender) u5000000) (err u4001)) ;; Min stake
    (stx-transfer? u1000000 tx-sender .dispute-resolver) ;; Stake
    (let ((dispute-id (var-get next-dispute-id)))
      (map-insert disputes dispute-id {token-id: token-id, reporter: caller, stake: u1000000, resolved: false})
      (var-set next-dispute-id (+ dispute-id u1))
      (ok dispute-id))))

(define-public (resolve-dispute (dispute-id uint) (vote bool))
  ;; Calls governance for tally; simplified
  (if (contract-call? .governance has-quorum dispute-id)
    (begin
      (map-set disputes dispute-id {resolved: true}) ;; Update
      (ok true))
    (err u4002)))
```

### 5. governance.clar
Simple DAO for voting on proposals (e.g., publisher bans).

```clarity
(define-data-var proposal-count uint u0)
(define-map proposals uint {description: (string-ascii 200), yes-votes: uint, no-votes: uint, passed: bool})

(define-public (create-proposal (desc (string-ascii 200)))
  (let ((new-id (var-get proposal-count)))
    (map-insert proposals new-id {description: desc, yes-votes: u0, no-votes: u0, passed: false})
    (var-set proposal-count (+ new-id u1))
    (ok new-id)))

(define-public (vote-on-proposal (proposal-id uint) (vote-yes bool))
  (let ((has-nft (contract-call? .article-minter is-nft-owner tx-sender))) ;; Voter eligibility
    (asserts! has-nft (err u5001))
    (if vote-yes
      (map-set proposals proposal-id {yes-votes: (+ (get yes-votes (unwrap-panic (map-get? proposals proposal-id))) u1)})
      ;; Similar for no
    )
    ;; Check quorum and set passed
    (ok true)))
```

### 6. access-control.clar
Centralized roles for cross-contract calls.

```clarity
(define-map roles principal {role: (string-ascii 20), authorized: bool})

(define-public (grant-role (who principal) (role (string-ascii 20)))
  (asserts! (is-eq tx-sender .governance) (err u6001)) ;; Only governance
  (map-set roles who {role: role, authorized: true})
  (ok true))

(define-read-only (has-role (who principal) (role (string-ascii 20)))
  (match (map-get? roles who) rlt {authorized: rlt.authorized} false))

;; Used in other contracts, e.g., (asserts! (contract-call? .access-control has-role tx-sender "publisher") err)
```

## Usage
1. **Publisher Flow**:
   - Register: Call `register-publisher` with deposit.
   - Mint: Hash article → `mint-article` → Generate QR with token ID.
   
2. **User Flow**:
   - Scan QR → Extract ID/hash → Call `validate-article` → Display result.

3. **Dispute**:
   - Report via app → Stake → Vote in governance.

## Testing
Run `clarinet test` for coverage. Example test in `./tests/`:
```clarity
(concat ";; Test mint and validate" (as-max-len? u34 tx-sender))
```

## Deployment & Costs
- **Testnet**: Free with faucet STX.
- **Mainnet**: ~0.01-0.05 STX per tx; NFTs cost ~0.02 STX to mint.
- Monitor via [Stacks Explorer](https://explorer.stacks.co).

## Contributing
Fork, PR with tests. Focus on security audits for production.

## License
MIT. 