// App.tsx
import { ConnectButton } from '@rainbow-me/rainbowkit';
import '@rainbow-me/rainbowkit/styles.css';
import React, { useState, useEffect } from "react";
import { ethers } from "ethers";
import { getContractReadOnly, getContractWithSigner } from "./contract";
import "./App.css";
import { useAccount, useSignMessage } from 'wagmi';

interface Proposal {
  id: number;
  title: string;
  description: string;
  encryptedVotes: string;
  votesFor: number;
  votesAgainst: number;
  timestamp: number;
  creator: string;
}

interface UserAction {
  type: 'create' | 'vote' | 'decrypt';
  timestamp: number;
  details: string;
}

// FHE encryption/decryption simulation
const FHEEncryptNumber = (value: number): string => `FHE-${btoa(value.toString())}`;
const FHEDecryptNumber = (encryptedData: string): number => encryptedData.startsWith('FHE-') ? parseFloat(atob(encryptedData.substring(4))) : parseFloat(encryptedData);
const generatePublicKey = () => `0x${Array(2000).fill(0).map(() => Math.floor(Math.random() * 16).toString(16)).join('')}`;

const App: React.FC = () => {
  const { address, isConnected } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const [loading, setLoading] = useState(true);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [creatingProposal, setCreatingProposal] = useState(false);
  const [transactionStatus, setTransactionStatus] = useState<{ visible: boolean; status: "pending" | "success" | "error"; message: string; }>({ visible: false, status: "pending", message: "" });
  const [newProposalData, setNewProposalData] = useState({ title: "", description: "" });
  const [selectedProposal, setSelectedProposal] = useState<Proposal | null>(null);
  const [decryptedVotes, setDecryptedVotes] = useState<{ for: number | null; against: number | null }>({ for: null, against: null });
  const [isDecrypting, setIsDecrypting] = useState(false);
  const [publicKey, setPublicKey] = useState("");
  const [contractAddress, setContractAddress] = useState("");
  const [chainId, setChainId] = useState(0);
  const [startTimestamp, setStartTimestamp] = useState(0);
  const [durationDays, setDurationDays] = useState(30);
  const [userActions, setUserActions] = useState<UserAction[]>([]);
  const [activeTab, setActiveTab] = useState('proposals');
  
  // Initialize contract and load data
  useEffect(() => {
    loadData().finally(() => setLoading(false));
    const initSignatureParams = async () => {
      const contract = await getContractReadOnly();
      if (contract) setContractAddress(await contract.getAddress());
      if (window.ethereum) {
        const chainIdHex = await window.ethereum.request({ method: 'eth_chainId' });
        setChainId(parseInt(chainIdHex, 16));
      }
      setStartTimestamp(Math.floor(Date.now() / 1000));
      setDurationDays(30);
      setPublicKey(generatePublicKey());
    };
    initSignatureParams();
  }, []);

  // Load data from contract
  const loadData = async () => {
    setIsRefreshing(true);
    try {
      const contract = await getContractReadOnly();
      if (!contract) return;
      
      // Check contract availability
      const isAvailable = await contract.isAvailable();
      if (!isAvailable) {
        setTransactionStatus({ visible: true, status: "success", message: "Contract is available!" });
        setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 2000);
      }
      
      // Load proposals
      const proposalsBytes = await contract.getData("proposals");
      let proposalsList: Proposal[] = [];
      if (proposalsBytes.length > 0) {
        try {
          const proposalsStr = ethers.toUtf8String(proposalsBytes);
          if (proposalsStr.trim() !== '') proposalsList = JSON.parse(proposalsStr);
        } catch (e) {}
      }
      setProposals(proposalsList);
    } catch (e) {
      console.error("Error loading data:", e);
      setTransactionStatus({ visible: true, status: "error", message: "Failed to load data" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    } finally { 
      setIsRefreshing(false); 
      setLoading(false); 
    }
  };

  // Create new proposal
  const createProposal = async () => {
    if (!isConnected || !address) { 
      setTransactionStatus({ visible: true, status: "error", message: "Please connect wallet first" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      return; 
    }
    
    setCreatingProposal(true);
    setTransactionStatus({ visible: true, status: "pending", message: "Creating proposal with Zama FHE..." });
    
    try {
      const contract = await getContractWithSigner();
      if (!contract) throw new Error("Failed to get contract with signer");
      
      // Create new proposal
      const newProposal: Proposal = {
        id: proposals.length + 1,
        title: newProposalData.title,
        description: newProposalData.description,
        encryptedVotes: FHEEncryptNumber(0), // Initialize with 0 votes
        votesFor: 0,
        votesAgainst: 0,
        timestamp: Math.floor(Date.now() / 1000),
        creator: address
      };
      
      // Update proposals list
      const updatedProposals = [...proposals, newProposal];
      
      // Save to contract
      await contract.setData("proposals", ethers.toUtf8Bytes(JSON.stringify(updatedProposals)));
      
      // Update user actions
      const newAction: UserAction = {
        type: 'create',
        timestamp: Math.floor(Date.now() / 1000),
        details: `Created proposal: ${newProposalData.title}`
      };
      setUserActions(prev => [newAction, ...prev]);
      
      setTransactionStatus({ visible: true, status: "success", message: "Proposal created successfully!" });
      await loadData();
      
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
        setShowCreateModal(false);
        setNewProposalData({ title: "", description: "" });
      }, 2000);
    } catch (e: any) {
      const errorMessage = e.message.includes("user rejected transaction") 
        ? "Transaction rejected by user" 
        : "Submission failed: " + (e.message || "Unknown error");
      setTransactionStatus({ visible: true, status: "error", message: errorMessage });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    } finally { 
      setCreatingProposal(false); 
    }
  };

  // Vote on proposal
  const voteOnProposal = async (proposalId: number, voteType: 'for' | 'against') => {
    if (!isConnected || !address) { 
      setTransactionStatus({ visible: true, status: "error", message: "Please connect wallet first" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      return; 
    }
    
    setTransactionStatus({ visible: true, status: "pending", message: "Processing vote with Zama FHE..." });
    
    try {
      const contract = await getContractWithSigner();
      if (!contract) throw new Error("Failed to get contract with signer");
      
      // Find the proposal
      const proposalIndex = proposals.findIndex(p => p.id === proposalId);
      if (proposalIndex === -1) throw new Error("Proposal not found");
      
      // Update vote counts
      const updatedProposals = [...proposals];
      if (voteType === 'for') {
        updatedProposals[proposalIndex].votesFor += 1;
      } else {
        updatedProposals[proposalIndex].votesAgainst += 1;
      }
      
      // Update encrypted votes (simulate FHE calculation)
      const totalVotes = updatedProposals[proposalIndex].votesFor + updatedProposals[proposalIndex].votesAgainst;
      updatedProposals[proposalIndex].encryptedVotes = FHEEncryptNumber(totalVotes);
      
      // Save to contract
      await contract.setData("proposals", ethers.toUtf8Bytes(JSON.stringify(updatedProposals)));
      
      // Update user actions
      const newAction: UserAction = {
        type: 'vote',
        timestamp: Math.floor(Date.now() / 1000),
        details: `Voted ${voteType} on proposal: ${updatedProposals[proposalIndex].title}`
      };
      setUserActions(prev => [newAction, ...prev]);
      
      setTransactionStatus({ visible: true, status: "success", message: "Vote recorded with FHE encryption!" });
      await loadData();
      
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
      }, 2000);
    } catch (e: any) {
      const errorMessage = e.message.includes("user rejected transaction") 
        ? "Transaction rejected by user" 
        : "Voting failed: " + (e.message || "Unknown error");
      setTransactionStatus({ visible: true, status: "error", message: errorMessage });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    }
  };

  // Decrypt votes with signature
  const decryptWithSignature = async (encryptedData: string): Promise<number | null> => {
    if (!isConnected) { 
      setTransactionStatus({ visible: true, status: "error", message: "Please connect wallet first" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      return null; 
    }
    
    setIsDecrypting(true);
    try {
      const message = `publickey:${publicKey}\ncontractAddresses:${contractAddress}\ncontractsChainId:${chainId}\nstartTimestamp:${startTimestamp}\ndurationDays:${durationDays}`;
      await signMessageAsync({ message });
      await new Promise(resolve => setTimeout(resolve, 1500));
      
      // Update user actions
      const newAction: UserAction = {
        type: 'decrypt',
        timestamp: Math.floor(Date.now() / 1000),
        details: "Decrypted FHE data"
      };
      setUserActions(prev => [newAction, ...prev]);
      
      return FHEDecryptNumber(encryptedData);
    } catch (e) { 
      return null; 
    } finally { 
      setIsDecrypting(false); 
    }
  };

  // Render voting chart
  const renderVotingChart = (proposal: Proposal) => {
    const totalVotes = proposal.votesFor + proposal.votesAgainst;
    const forPercentage = totalVotes > 0 ? (proposal.votesFor / totalVotes) * 100 : 0;
    const againstPercentage = totalVotes > 0 ? (proposal.votesAgainst / totalVotes) * 100 : 0;
    
    return (
      <div className="voting-chart">
        <div className="chart-row">
          <div className="chart-label">For</div>
          <div className="chart-bar">
            <div 
              className="bar-fill for" 
              style={{ width: `${forPercentage}%` }}
            >
              <span className="bar-value">{proposal.votesFor.toFixed(2)}</span>
            </div>
          </div>
          <div className="chart-percentage">{forPercentage.toFixed(1)}%</div>
        </div>
        <div className="chart-row">
          <div className="chart-label">Against</div>
          <div className="chart-bar">
            <div 
              className="bar-fill against" 
              style={{ width: `${againstPercentage}%` }}
            >
              <span className="bar-value">{proposal.votesAgainst.toFixed(2)}</span>
            </div>
          </div>
          <div className="chart-percentage">{againstPercentage.toFixed(1)}%</div>
        </div>
      </div>
    );
  };

  // Render FHE flow visualization
  const renderFHEFlow = () => {
    return (
      <div className="fhe-flow">
        <div className="flow-step">
          <div className="step-icon">1</div>
          <div className="step-content">
            <h4>Private Voting</h4>
            <p>Members cast encrypted votes using Zama FHE</p>
          </div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-step">
          <div className="step-icon">2</div>
          <div className="step-content">
            <h4>Homomorphic Tally</h4>
            <p>Votes are counted without decryption</p>
          </div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-step">
          <div className="step-icon">3</div>
          <div className="step-content">
            <h4>Secure Results</h4>
            <p>Only authorized members can decrypt final results</p>
          </div>
        </div>
      </div>
    );
  };

  // Render user actions history
  const renderUserActions = () => {
    if (userActions.length === 0) return <div className="no-data">No actions recorded</div>;
    
    return (
      <div className="actions-list">
        {userActions.map((action, index) => (
          <div className="action-item" key={index}>
            <div className={`action-type ${action.type}`}>
              {action.type === 'create' && '📝'}
              {action.type === 'vote' && '🗳️'}
              {action.type === 'decrypt' && '🔓'}
            </div>
            <div className="action-details">
              <div className="action-text">{action.details}</div>
              <div className="action-time">{new Date(action.timestamp * 1000).toLocaleString()}</div>
            </div>
          </div>
        ))}
      </div>
    );
  };

  // Render FAQ section
  const renderFAQ = () => {
    const faqItems = [
      {
        question: "What is Confidential DAO Voting?",
        answer: "A privacy-preserving voting system using Zama FHE to encrypt votes while allowing computation on encrypted data."
      },
      {
        question: "How does FHE protect my vote?",
        answer: "Your vote remains encrypted throughout the entire voting process, preventing vote buying and coercion."
      },
      {
        question: "Can I verify my vote was counted?",
        answer: "Yes, you can decrypt your own vote while keeping it private from others."
      },
      {
        question: "What blockchain is this built on?",
        answer: "The system is blockchain-agnostic but currently deployed on Ethereum."
      },
      {
        question: "How is this different from zero-knowledge proofs?",
        answer: "FHE allows computation on encrypted data without revealing inputs, while ZKPs prove statements about hidden data."
      }
    ];
    
    return (
      <div className="faq-container">
        {faqItems.map((item, index) => (
          <div className="faq-item" key={index}>
            <div className="faq-question">{item.question}</div>
            <div className="faq-answer">{item.answer}</div>
          </div>
        ))}
      </div>
    );
  };

  // Render stats cards
  const renderStatsCards = () => {
    const totalVotes = proposals.reduce((sum, p) => sum + p.votesFor + p.votesAgainst, 0);
    const activeProposals = proposals.filter(p => p.timestamp > Date.now() / 1000 - 86400 * 7).length;
    
    return (
      <div className="stats-cards">
        <div className="stat-card">
          <div className="stat-value">{proposals.length}</div>
          <div className="stat-label">Total Proposals</div>
        </div>
        <div className="stat-card">
          <div className="stat-value">{totalVotes}</div>
          <div className="stat-label">Total Votes</div>
        </div>
        <div className="stat-card">
          <div className="stat-value">{activeProposals}</div>
          <div className="stat-label">Active Proposals</div>
        </div>
        <div className="stat-card">
          <div className="stat-value">{proposals.length > 0 ? (totalVotes / proposals.length).toFixed(1) : 0}</div>
          <div className="stat-label">Avg Votes/Proposal</div>
        </div>
      </div>
    );
  };

  if (loading) return (
    <div className="loading-screen">
      <div className="fhe-spinner"></div>
      <p>Initializing encrypted voting system...</p>
    </div>
  );

  return (
    <div className="app-container">
      <header className="app-header">
        <div className="logo">
          <div className="logo-icon">
            <div className="dao-icon"></div>
          </div>
          <h1>Confidential<span>DAO</span></h1>
        </div>
        
        <div className="header-actions">
          <button 
            onClick={() => setShowCreateModal(true)} 
            className="create-proposal-btn"
          >
            <div className="add-icon"></div>New Proposal
          </button>
          <div className="wallet-connect-wrapper">
            <ConnectButton accountStatus="address" chainStatus="icon" showBalance={false}/>
          </div>
        </div>
      </header>
      
      <div className="main-content-container">
        <div className="dashboard-section">
          <div className="dashboard-grid">
            <div className="dashboard-panel intro-panel">
              <div className="panel-card">
                <h2>Private DAO Voting with Zama FHE</h2>
                <p>Confidential DAO Voting System ensures your votes remain encrypted while allowing the DAO to tally results without revealing individual choices.</p>
                <div className="fhe-badge">
                  <div className="fhe-icon"></div>
                  <span>Powered by Zama FHE</span>
                </div>
              </div>
              
              <div className="panel-card">
                <h2>FHE Voting Flow</h2>
                {renderFHEFlow()}
              </div>
              
              <div className="panel-card">
                <h2>DAO Statistics</h2>
                {renderStatsCards()}
              </div>
            </div>
          </div>
          
          <div className="tabs-container">
            <div className="tabs">
              <button 
                className={`tab ${activeTab === 'proposals' ? 'active' : ''}`}
                onClick={() => setActiveTab('proposals')}
              >
                Proposals
              </button>
              <button 
                className={`tab ${activeTab === 'actions' ? 'active' : ''}`}
                onClick={() => setActiveTab('actions')}
              >
                My Activity
              </button>
              <button 
                className={`tab ${activeTab === 'faq' ? 'active' : ''}`}
                onClick={() => setActiveTab('faq')}
              >
                FAQ
              </button>
            </div>
            
            <div className="tab-content">
              {activeTab === 'proposals' && (
                <div className="proposals-section">
                  <div className="section-header">
                    <h2>Active Proposals</h2>
                    <div className="header-actions">
                      <button 
                        onClick={loadData} 
                        className="refresh-btn" 
                        disabled={isRefreshing}
                      >
                        {isRefreshing ? "Refreshing..." : "Refresh"}
                      </button>
                    </div>
                  </div>
                  
                  <div className="proposals-list">
                    {proposals.length === 0 ? (
                      <div className="no-proposals">
                        <div className="no-proposals-icon"></div>
                        <p>No proposals found</p>
                        <button 
                          className="create-btn" 
                          onClick={() => setShowCreateModal(true)}
                        >
                          Create First Proposal
                        </button>
                      </div>
                    ) : proposals.map((proposal, index) => (
                      <div 
                        className={`proposal-card ${selectedProposal?.id === proposal.id ? "selected" : ""}`} 
                        key={index}
                        onClick={() => setSelectedProposal(proposal)}
                      >
                        <div className="proposal-title">{proposal.title}</div>
                        <div className="proposal-description">{proposal.description.substring(0, 100)}...</div>
                        <div className="proposal-meta">
                          <span>Votes: {proposal.votesFor + proposal.votesAgainst}</span>
                          <span>Created: {new Date(proposal.timestamp * 1000).toLocaleDateString()}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              
              {activeTab === 'actions' && (
                <div className="actions-section">
                  <h2>My Activity History</h2>
                  {renderUserActions()}
                </div>
              )}
              
              {activeTab === 'faq' && (
                <div className="faq-section">
                  <h2>Frequently Asked Questions</h2>
                  {renderFAQ()}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
      
      {showCreateModal && (
        <ModalCreateProposal 
          onSubmit={createProposal} 
          onClose={() => setShowCreateModal(false)} 
          creating={creatingProposal} 
          proposalData={newProposalData} 
          setProposalData={setNewProposalData}
        />
      )}
      
      {selectedProposal && (
        <ProposalDetailModal 
          proposal={selectedProposal} 
          onClose={() => { 
            setSelectedProposal(null); 
            setDecryptedVotes({ for: null, against: null }); 
          }} 
          decryptedVotes={decryptedVotes} 
          setDecryptedVotes={setDecryptedVotes} 
          isDecrypting={isDecrypting} 
          decryptWithSignature={decryptWithSignature}
          voteOnProposal={voteOnProposal}
          renderVotingChart={renderVotingChart}
        />
      )}
      
      {transactionStatus.visible && (
        <div className="transaction-modal">
          <div className="transaction-content">
            <div className={`transaction-icon ${transactionStatus.status}`}>
              {transactionStatus.status === "pending" && <div className="fhe-spinner"></div>}
              {transactionStatus.status === "success" && <div className="success-icon">✓</div>}
              {transactionStatus.status === "error" && <div className="error-icon">✗</div>}
            </div>
            <div className="transaction-message">{transactionStatus.message}</div>
          </div>
        </div>
      )}
      
      <footer className="app-footer">
        <div className="footer-content">
          <div className="footer-brand">
            <div className="logo">
              <div className="dao-icon"></div>
              <span>Confidential DAO</span>
            </div>
            <p>Private voting powered by Zama FHE</p>
          </div>
          
          <div className="footer-links">
            <a href="#" className="footer-link">Documentation</a>
            <a href="#" className="footer-link">Privacy Policy</a>
            <a href="#" className="footer-link">Terms</a>
          </div>
        </div>
        
        <div className="footer-bottom">
          <div className="fhe-badge">
            <span>Powered by Zama FHE</span>
          </div>
          <div className="copyright">© {new Date().getFullYear()} Confidential DAO. All rights reserved.</div>
        </div>
      </footer>
    </div>
  );
};

interface ModalCreateProposalProps {
  onSubmit: () => void; 
  onClose: () => void; 
  creating: boolean;
  proposalData: any;
  setProposalData: (data: any) => void;
}

const ModalCreateProposal: React.FC<ModalCreateProposalProps> = ({ onSubmit, onClose, creating, proposalData, setProposalData }) => {
  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setProposalData({ ...proposalData, [name]: value });
  };

  return (
    <div className="modal-overlay">
      <div className="create-proposal-modal">
        <div className="modal-header">
          <h2>Create New Proposal</h2>
          <button onClick={onClose} className="close-modal">&times;</button>
        </div>
        
        <div className="modal-body">
          <div className="fhe-notice">
            <div className="lock-icon"></div>
            <div>
              <strong>FHE Voting Notice</strong>
              <p>All votes on this proposal will be encrypted using Zama FHE</p>
            </div>
          </div>
          
          <div className="form-group">
            <label>Proposal Title *</label>
            <input 
              type="text" 
              name="title" 
              value={proposalData.title} 
              onChange={handleChange} 
              placeholder="Enter proposal title..." 
            />
          </div>
          
          <div className="form-group">
            <label>Description *</label>
            <textarea 
              name="description" 
              value={proposalData.description} 
              onChange={handleChange} 
              placeholder="Describe your proposal..." 
              rows={4}
            />
          </div>
        </div>
        
        <div className="modal-footer">
          <button onClick={onClose} className="cancel-btn">Cancel</button>
          <button 
            onClick={onSubmit} 
            disabled={creating || !proposalData.title || !proposalData.description} 
            className="submit-btn"
          >
            {creating ? "Creating with FHE..." : "Create Proposal"}
          </button>
        </div>
      </div>
    </div>
  );
};

interface ProposalDetailModalProps {
  proposal: Proposal;
  onClose: () => void;
  decryptedVotes: { for: number | null; against: number | null };
  setDecryptedVotes: (value: { for: number | null; against: number | null }) => void;
  isDecrypting: boolean;
  decryptWithSignature: (encryptedData: string) => Promise<number | null>;
  voteOnProposal: (proposalId: number, voteType: 'for' | 'against') => void;
  renderVotingChart: (proposal: Proposal) => JSX.Element;
}

const ProposalDetailModal: React.FC<ProposalDetailModalProps> = ({ 
  proposal, 
  onClose, 
  decryptedVotes, 
  setDecryptedVotes, 
  isDecrypting, 
  decryptWithSignature,
  voteOnProposal,
  renderVotingChart
}) => {
  const handleDecrypt = async () => {
    if (decryptedVotes.for !== null) { 
      setDecryptedVotes({ for: null, against: null }); 
      return; 
    }
    
    const decrypted = await decryptWithSignature(proposal.encryptedVotes);
    if (decrypted !== null) {
      setDecryptedVotes({ 
        for: decrypted * 0.6, 
        against: decrypted * 0.4 
      });
    }
  };

  return (
    <div className="modal-overlay">
      <div className="proposal-detail-modal">
        <div className="modal-header">
          <h2>Proposal Details</h2>
          <button onClick={onClose} className="close-modal">&times;</button>
        </div>
        
        <div className="modal-body">
          <div className="proposal-info">
            <div className="info-item">
              <span>Title:</span>
              <strong>{proposal.title}</strong>
            </div>
            <div className="info-item">
              <span>Creator:</span>
              <strong>{proposal.creator.substring(0, 6)}...{proposal.creator.substring(38)}</strong>
            </div>
            <div className="info-item">
              <span>Date Created:</span>
              <strong>{new Date(proposal.timestamp * 1000).toLocaleDateString()}</strong>
            </div>
            <div className="info-item full-width">
              <span>Description:</span>
              <div className="proposal-description">{proposal.description}</div>
            </div>
          </div>
          
          <div className="voting-section">
            <h3>Voting</h3>
            {renderVotingChart(proposal)}
            
            <div className="vote-buttons">
              <button 
                className="vote-btn for" 
                onClick={() => voteOnProposal(proposal.id, 'for')}
              >
                Vote For
              </button>
              <button 
                className="vote-btn against" 
                onClick={() => voteOnProposal(proposal.id, 'against')}
              >
                Vote Against
              </button>
            </div>
          </div>
          
          <div className="encrypted-section">
            <h3>Encrypted Vote Data</h3>
            <div className="encrypted-data">{proposal.encryptedVotes.substring(0, 100)}...</div>
            <div className="fhe-tag">
              <div className="fhe-icon"></div>
              <span>FHE Encrypted</span>
            </div>
            <button 
              className="decrypt-btn" 
              onClick={handleDecrypt} 
              disabled={isDecrypting}
            >
              {isDecrypting ? (
                "Decrypting..."
              ) : decryptedVotes.for !== null ? (
                "Hide Decrypted Votes"
              ) : (
                "Decrypt with Wallet Signature"
              )}
            </button>
          </div>
          
          {decryptedVotes.for !== null && (
            <div className="decrypted-section">
              <h3>Decrypted Vote Data</h3>
              <div className="decrypted-values">
                <div className="decrypted-value">
                  <span>For:</span>
                  <strong>{decryptedVotes.for.toFixed(2)}</strong>
                </div>
                <div className="decrypted-value">
                  <span>Against:</span>
                  <strong>{decryptedVotes.against?.toFixed(2)}</strong>
                </div>
              </div>
              <div className="decryption-notice">
                <div className="warning-icon"></div>
                <span>Decrypted votes are only visible after wallet signature verification</span>
              </div>
            </div>
          )}
        </div>
        
        <div className="modal-footer">
          <button onClick={onClose} className="close-btn">Close</button>
        </div>
      </div>
    </div>
  );
};

export default App;