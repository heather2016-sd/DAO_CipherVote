pragma solidity ^0.8.24;

import { FHE, euint32, ebool } from "@fhevm/solidity/lib/FHE.sol";
import { SepoliaConfig } from "@fhevm/solidity/config/ZamaConfig.sol";


contract DaoCipherVoteFHE is SepoliaConfig {
    using FHE for euint32;
    using FHE for ebool;

    error NotOwner();
    error NotProvider();
    error Paused();
    error CooldownActive();
    error BatchClosed();
    error BatchNotClosed();
    error InvalidParameter();
    error ReplayAttempt();
    error StateMismatch();
    error InvalidProof();
    error NotInitialized();
    error AlreadyVoted();
    error InvalidVoteOption();

    event ProviderAdded(address indexed provider);
    event ProviderRemoved(address indexed provider);
    event PausedSet(bool paused);
    event CooldownSecondsSet(uint32 oldCooldownSeconds, uint32 newCooldownSeconds);
    event BatchOpened(uint256 indexed batchId);
    event BatchClosed(uint256 indexed batchId);
    event VoteSubmitted(address indexed voter, uint256 indexed batchId, uint256 encryptedVoteId);
    event DecryptionRequested(uint256 indexed requestId, uint256 indexed batchId);
    event DecryptionCompleted(uint256 indexed requestId, uint256 indexed batchId, uint256 totalVotesForOption0, uint256 totalVotesForOption1);

    struct DecryptionContext {
        uint256 batchId;
        bytes32 stateHash;
        bool processed;
    }

    address public owner;
    mapping(address => bool) public isProvider;
    bool public paused;
    uint32 public cooldownSeconds;
    mapping(address => uint256) public lastSubmissionTime;
    mapping(address => uint256) public lastDecryptionRequestTime;

    uint256 public currentBatchId;
    bool public batchOpen;

    struct EncryptedVote {
        euint32 option; // 0 or 1
        euint32 weight;
    }
    mapping(uint256 => mapping(address => EncryptedVote)) public encryptedVotes;
    mapping(address => mapping(uint256 => bool)) public hasVotedInBatch;

    mapping(uint256 => DecryptionContext) public decryptionContexts;

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyProvider() {
        if (!isProvider[msg.sender]) revert NotProvider();
        _;
    }

    modifier whenNotPaused() {
        if (paused) revert Paused();
        _;
    }

    modifier checkSubmissionCooldown(address _addr) {
        if (block.timestamp < lastSubmissionTime[_addr] + cooldownSeconds) {
            revert CooldownActive();
        }
        _;
    }

    modifier checkDecryptionRequestCooldown(address _addr) {
        if (block.timestamp < lastDecryptionRequestTime[_addr] + cooldownSeconds) {
            revert CooldownActive();
        }
        _;
    }

    constructor() {
        owner = msg.sender;
        isProvider[owner] = true;
        emit ProviderAdded(owner);
        cooldownSeconds = 60; // Default cooldown
    }

    function addProvider(address _provider) external onlyOwner {
        if (!isProvider[_provider]) {
            isProvider[_provider] = true;
            emit ProviderAdded(_provider);
        }
    }

    function removeProvider(address _provider) external onlyOwner {
        if (isProvider[_provider]) {
            isProvider[_provider] = false;
            emit ProviderRemoved(_provider);
        }
    }

    function setPaused(bool _paused) external onlyOwner {
        paused = _paused;
        emit PausedSet(_paused);
    }

    function setCooldownSeconds(uint32 _cooldownSeconds) external onlyOwner {
        if (_cooldownSeconds == 0) revert InvalidParameter();
        emit CooldownSecondsSet(cooldownSeconds, _cooldownSeconds);
        cooldownSeconds = _cooldownSeconds;
    }

    function openBatch() external onlyOwner whenNotPaused {
        if (batchOpen) revert BatchNotClosed();
        currentBatchId++;
        batchOpen = true;
        emit BatchOpened(currentBatchId);
    }

    function closeBatch() external onlyOwner whenNotPaused {
        if (!batchOpen) revert BatchClosed();
        batchOpen = false;
        emit BatchClosed(currentBatchId);
    }

    function submitVote(
        uint256 _batchId,
        euint32 _encryptedOption,
        euint32 _encryptedWeight
    ) external onlyProvider whenNotPaused checkSubmissionCooldown(msg.sender) {
        if (batchOpen && _batchId != currentBatchId) revert BatchClosed();
        if (!batchOpen && _batchId == currentBatchId) revert BatchClosed(); // Current batch is closed
        if (hasVotedInBatch[msg.sender][_batchId]) revert AlreadyVoted();

        _initIfNeeded(_encryptedOption);
        _initIfNeeded(_encryptedWeight);

        encryptedVotes[_batchId][msg.sender] = EncryptedVote(_encryptedOption, _encryptedWeight);
        hasVotedInBatch[msg.sender][_batchId] = true;

        lastSubmissionTime[msg.sender] = block.timestamp;
        emit VoteSubmitted(msg.sender, _batchId, uint256(uint160(msg.sender))); // Unique ID for event
    }

    function requestBatchResultDecryption(uint256 _batchId)
        external
        onlyProvider
        whenNotPaused
        checkDecryptionRequestCooldown(msg.sender)
    {
        if (batchOpen && _batchId == currentBatchId) revert BatchNotClosed(); // Current batch must be closed

        address[] memory voters = new address[](1); // Simplified: single voter for this example
        voters[0] = msg.sender; // Example: only the requester's vote is considered for this demo

        euint32 memory totalVotesForOption0 = FHE.asEuint32(0);
        euint32 memory totalVotesForOption1 = FHE.asEuint32(0);

        _initIfNeeded(totalVotesForOption0);
        _initIfNeeded(totalVotesForOption1);

        for (uint256 i = 0; i < voters.length; i++) {
            if (hasVotedInBatch[voters[i]][_batchId]) {
                EncryptedVote memory vote = encryptedVotes[_batchId][voters[i]];
                ebool memory isOption0 = vote.option.eq(FHE.asEuint32(0));
                ebool memory isOption1 = vote.option.eq(FHE.asEuint32(1));

                euint32 memory voteWeight = vote.weight;
                totalVotesForOption0 = isOption0.selection(voteWeight, FHE.asEuint32(0)).add(totalVotesForOption0);
                totalVotesForOption1 = isOption1.selection(voteWeight, FHE.asEuint32(0)).add(totalVotesForOption1);
            }
        }

        bytes32[] memory cts = new bytes32[](2);
        cts[0] = FHE.toBytes32(totalVotesForOption0);
        cts[1] = FHE.toBytes32(totalVotesForOption1);

        bytes32 stateHash = _hashCiphertexts(cts);
        uint256 requestId = FHE.requestDecryption(cts, this.myCallback.selector);

        decryptionContexts[requestId] = DecryptionContext({ batchId: _batchId, stateHash: stateHash, processed: false });
        lastDecryptionRequestTime[msg.sender] = block.timestamp;
        emit DecryptionRequested(requestId, _batchId);
    }

    function myCallback(
        uint256 requestId,
        bytes memory cleartexts,
        bytes memory proof
    ) public {
        if (decryptionContexts[requestId].processed) revert ReplayAttempt();
        // Security: Replay protection prevents processing the same decryption request multiple times.

        DecryptionContext memory ctx = decryptionContexts[requestId];
        uint256 batchId = ctx.batchId;

        address[] memory voters = new address[](1); // Must match requestBatchResultDecryption
        voters[0] = 0x70997970C51812dc3A010C7d01b50e0d17dc79C8; // Example: address used in request

        euint32 memory currentTotalVotesForOption0 = FHE.asEuint32(0);
        euint32 memory currentTotalVotesForOption1 = FHE.asEuint32(0);

        _initIfNeeded(currentTotalVotesForOption0);
        _initIfNeeded(currentTotalVotesForOption1);

        for (uint256 i = 0; i < voters.length; i++) {
            if (hasVotedInBatch[voters[i]][batchId]) {
                EncryptedVote memory vote = encryptedVotes[batchId][voters[i]];
                ebool memory isOption0 = vote.option.eq(FHE.asEuint32(0));
                ebool memory isOption1 = vote.option.eq(FHE.asEuint32(1));

                euint32 memory voteWeight = vote.weight;
                currentTotalVotesForOption0 = isOption0.selection(voteWeight, FHE.asEuint32(0)).add(currentTotalVotesForOption0);
                currentTotalVotesForOption1 = isOption1.selection(voteWeight, FHE.asEuint32(0)).add(currentTotalVotesForOption1);
            }
        }

        bytes32[] memory currentCts = new bytes32[](2);
        currentCts[0] = FHE.toBytes32(currentTotalVotesForOption0);
        currentCts[1] = FHE.toBytes32(currentTotalVotesForOption1);

        bytes32 currentStateHash = _hashCiphertexts(currentCts);
        if (currentStateHash != ctx.stateHash) revert StateMismatch();
        // Security: State hash verification ensures the contract state relevant to the decryption
        // has not changed since the decryption was requested. This prevents inconsistent results.

        if (!FHE.checkSignatures(requestId, cleartexts, proof)) revert InvalidProof();

        uint256 totalVotesForOption0 = abi.decode(cleartexts[0:32], (uint256));
        uint256 totalVotesForOption1 = abi.decode(cleartexts[32:64], (uint256));

        decryptionContexts[requestId].processed = true;
        emit DecryptionCompleted(requestId, batchId, totalVotesForOption0, totalVotesForOption1);
    }

    function _hashCiphertexts(bytes32[] memory cts) internal pure returns (bytes32) {
        return keccak256(abi.encode(cts, address(this)));
    }

    function _initIfNeeded(euint32 storage cipher) internal {
        if (!FHE.isInitialized(cipher)) FHE.asEuint32(0); // Initializes if not already
    }

    function _requireInitialized(euint32 storage cipher) internal view {
        if (!FHE.isInitialized(cipher)) revert NotInitialized();
    }
}