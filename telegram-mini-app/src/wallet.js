import { createHash, createPublicKey, verify, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Address, Cell, contractAddress, loadStateInit, loadTransaction, fromNano } from '@ton/core';
import { HttpError, digest } from './auth.js';
const contracts = JSON.parse(readFileSync(new URL('./wallet-contracts.json', import.meta.url))).wallets;
const sha = value => createHash('sha256').update(value).digest();
const fail = () => {
  throw new HttpError(400, 'Wallet verification failed. Reconnect and approve a fresh ownership request.');
};
export function proofDigest(address, proof) {
  const addr = Address.parse(address),
    domain = Buffer.from(proof.domain.value, 'utf8');
  const workchain = Buffer.alloc(4);
  workchain.writeInt32BE(addr.workChain);
  const length = Buffer.alloc(4);
  length.writeUInt32LE(domain.length);
  const timestamp = Buffer.alloc(8);
  timestamp.writeBigUInt64LE(BigInt(proof.timestamp));
  return sha(Buffer.concat([Buffer.from([255, 255]), Buffer.from('ton-connect'), sha(Buffer.concat([Buffer.from('ton-proof-item-v2/'), workchain, addr.hash, length, domain, timestamp, Buffer.from(proof.payload, 'utf8')]))]));
}
export function verifyWalletProof(data, {
  domain,
  network,
  now = Date.now()
}) {
  try {
    const {
      address,
      chain,
      walletStateInit,
      publicKey,
      proof
    } = data;
    if (!['-239','-3'].includes(network) || chain !== network || typeof address !== 'string' || address.length > 100 || typeof walletStateInit !== 'string' || walletStateInit.length > 12000 || !proof || typeof proof !== 'object') fail();
    if (typeof proof.timestamp !== 'number' && !(typeof proof.timestamp === 'string' && /^\d{1,12}$/.test(proof.timestamp))) fail();
    const stamp = Number(proof.timestamp);
    if (!Number.isSafeInteger(stamp) || stamp < 0 || now / 1000 - stamp > 300 || stamp - now / 1000 > 30) fail();
    if (proof.domain?.value !== domain || proof.domain.lengthBytes !== Buffer.byteLength(domain) || typeof proof.payload !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(proof.payload)) fail();
    // Wallets may return standard or URL-safe base64, with or without padding.
    if (typeof proof.signature !== 'string' || !/^(?:[A-Za-z0-9+/]{86}|[A-Za-z0-9_-]{86})(?:==)?$/.test(proof.signature)) fail();
    const signature = Buffer.from(proof.signature, 'base64');
    if (signature.length !== 64) fail();
    const addr = Address.parse(address);
    if (![0, -1].includes(addr.workChain)) fail();
    const roots = Cell.fromBoc(Buffer.from(walletStateInit, 'base64'));
    if (roots.length !== 1) fail();
    const state = loadStateInit(roots[0].beginParse());
    if (!state.code || !state.data || !contractAddress(addr.workChain, state).equals(addr)) fail();
    const known = contracts.find(c => c.codeHash === state.code.hash().toString('hex'));
    if (!known) throw new HttpError(400, 'This wallet version is not supported yet. Use a supported standard TON wallet.');
    const slice = state.data.beginParse();
    if (known.layout === 'v5') slice.loadBit();
    slice.loadUint(32);
    if (known.layout !== 'v1v2') slice.loadUint(32);
    const key = slice.loadBuffer(32);
    if (publicKey !== undefined && (typeof publicKey !== 'string' || !/^[a-f0-9]{64}$/i.test(publicKey) || !key.equals(Buffer.from(publicKey, 'hex')))) fail();
    const edKey = createPublicKey({
      key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), key]),
      format: 'der',
      type: 'spki'
    });
    if (!verify(null, proofDigest(address, proof), edKey, signature)) fail();
    return {
      address: addr.toRawString(),
      friendlyAddress: addr.toString({
        bounceable: false,
        testOnly: network === '-3'
      }),
      network,
      version: known.name
    };
  } catch (e) {
    if (e instanceof HttpError) throw e;
    fail();
  }
}
export class WalletService {
  constructor(store, {
    network = 'mainnet',
    rpcUrl = '',
    apiKey = '',
    fetcher = fetch
  } = {}) {
    if (!['mainnet','testnet'].includes(network)) throw new Error('Invalid TON network.');
    this.store = store;
    this.network = network;
    this.chain = network === 'testnet' ? '-3' : '-239';
    this.fetcher = fetcher;
    this.apiKey = apiKey;
    this.rpcUrl = rpcUrl || (network === 'testnet' ? 'https://testnet.toncenter.com/api/v2/jsonRPC' : 'https://toncenter.com/api/v2/jsonRPC');
    const url = new URL(this.rpcUrl);
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('TON_RPC_URL must be an HTTPS endpoint.');
    this.cache = new Map();
    this.balanceCache = new Map();
    this.balanceRequests = new Map();
  }
  static async open(store, options = {}) {
    const wallet = new WalletService(store, options);
    if (store.db.kind === 'sqlite') await store.db.exec(`CREATE TABLE IF NOT EXISTS wallet_challenges(session_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),payload_hash TEXT NOT NULL,expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS wallets(user_id TEXT PRIMARY KEY REFERENCES users(id),address TEXT NOT NULL,network TEXT NOT NULL,friendly_address TEXT NOT NULL,verified_at INTEGER NOT NULL,UNIQUE(network,address));`);
    return wallet;
  }
  async challenge(uid, token) {
    await this.store.requireOnboarding(uid);
    const payload = randomBytes(32).toString('base64url');
    await this.store.db.prepare('DELETE FROM wallet_challenges WHERE expires_at<=?').run(this.store.now());
    await this.store.db.prepare('INSERT INTO wallet_challenges VALUES(?,?,?,?) ON CONFLICT(session_hash) DO UPDATE SET payload_hash=excluded.payload_hash,expires_at=excluded.expires_at,user_id=excluded.user_id').run(digest(token), uid, digest(payload), this.store.now() + 5 * 60000);
    return {
      payload,
      expiresAt: this.store.now() + 5 * 60000
    };
  }
  async link(uid, token, data, domain) {
    await this.store.requireOnboarding(uid);
    const get = async () => await this.store.db.prepare('SELECT * FROM wallet_challenges WHERE session_hash=? AND user_id=?').get(digest(token), uid);
    const valid = c => c && c.expires_at > this.store.now() && typeof data.proof?.payload === 'string' && c.payload_hash === digest(data.proof.payload);
    if (!valid(await get())) throw new HttpError(409, 'Wallet request expired or already used. Connect again.');
    const wallet = verifyWalletProof(data, {
      domain,
      network: this.chain,
      now: this.store.now()
    });
    return await this.store.tx(async () => {
      if (!valid(await get())) throw new HttpError(409, 'Wallet request expired or already used. Connect again.');
      const owner = await this.store.db.prepare('SELECT user_id FROM wallets WHERE address=? AND network=?').get(wallet.address, this.chain);
      if (owner && owner.user_id !== uid) throw new HttpError(409, 'This wallet is already linked to another PRUVO account.');
      await this.store.db.prepare('INSERT INTO wallets VALUES(?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET address=excluded.address,network=excluded.network,friendly_address=excluded.friendly_address,verified_at=excluded.verified_at').run(uid, wallet.address, this.chain, wallet.friendlyAddress, this.store.now());
      await this.store.db.prepare('DELETE FROM wallet_challenges WHERE session_hash=?').run(digest(token));
      return await this.status(uid);
    });
  }
  async status(uid) {
    const row = await this.store.db.prepare('SELECT * FROM wallets WHERE user_id=?').get(uid);
    if (!row || row.network !== this.chain) return {
      connected: false,
      network: this.network,
      reconnectRequired: !!row
    };
    return {
      connected: true,
      address: row.address,
      friendlyAddress: row.friendly_address,
      network: this.network,
      networkMatches: row.network === this.chain,
      verifiedAt: row.verified_at,
      explorerUrl: `https://${this.network==='testnet'?'testnet.':''}tonviewer.com/${row.friendly_address}`
    };
  }
  async disconnect(uid) {
    return await this.store.tx(async () => {
      await this.store.db.prepare('DELETE FROM wallets WHERE user_id=?').run(uid);
      await this.store.db.prepare('DELETE FROM wallet_challenges WHERE user_id=?').run(uid);
      this.cache.delete(uid);
      this.balanceCache.delete(uid);
      return await this.status(uid);
    });
  }
  async rpc(method, params) {
    try {
      const request = {
        method: 'POST',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          ...(this.apiKey && !this.apiKeyRejected ? {
            'X-API-Key': this.apiKey
          } : {})
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method,
          params
        }),
        signal: AbortSignal.timeout(10000)
      };
      let response=await this.fetcher(this.rpcUrl,request);
      if(response.status===401&&request.headers['X-API-Key']){
        // Public TON reads can continue when an optional provider key has expired.
        this.apiKeyRejected=true;await response.body?.cancel();
        const headers={...request.headers};delete headers['X-API-Key'];
        response=await this.fetcher(this.rpcUrl,{...request,headers,signal:AbortSignal.timeout(10000)});
      }
      if (!response.ok) throw Error();
      const reader = response.body.getReader();
      let size = 0;
      const chunks = [];
      while (true) {
        const {
          value,
          done
        } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 512000) {
          await reader.cancel();
          throw Error();
        }
        chunks.push(Buffer.from(value));
      }
      const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (data.error || data.ok === false || !data.result) throw Error();
      return data.result;
    } catch {
      throw new HttpError(503, 'The TON network is temporarily unavailable. Your wallet link is safe. Please retry.');
    }
  }
  async balance(uid) {
    const linked = await this.status(uid);
    if (!linked.connected) throw new HttpError(409, 'Connect your wallet first.');
    if (!linked.networkMatches) throw new HttpError(409, 'Reconnect your wallet on the selected network.');
    const cached=this.balanceCache.get(uid);
    if(cached&&cached.address===linked.address&&cached.expires>this.store.now())return {...linked,...cached.value};
    const key=uid+':'+linked.address;
    if(this.balanceRequests.has(key))return this.balanceRequests.get(key);
    const pending=(async()=>{
      const info=await this.rpc('getAddressInformation',{address:linked.address});
      if(typeof info.balance!=='string'||!/^\d{1,40}$/.test(info.balance))throw new HttpError(503,'Could not read the wallet balance. Please retry.');
      if((await this.status(uid)).address!==linked.address)throw new HttpError(409,'Wallet connection changed. Refresh to continue.');
      const value={balance:fromNano(info.balance),accountState:['active','uninitialized','uninit','frozen'].includes(info.state)?info.state:'unknown',updatedAt:this.store.now()};
      this.balanceCache.set(uid,{address:linked.address,expires:this.store.now()+15000,value});
      if(this.balanceCache.size>500)this.balanceCache.delete(this.balanceCache.keys().next().value);
      return {...linked,...value};
    })();
    this.balanceRequests.set(key,pending);
    try{return await pending;}finally{this.balanceRequests.delete(key);}
  }
  async activity(uid) {
    const linked = await this.balance(uid);
    const old = this.cache.get(uid);
    if (old && old.address === linked.address && old.expires > this.store.now()) return old.value;
    let history;
    try{
      // Undeployed wallets can already have incoming transfers and a funded balance.
      history=await this.rpc('getTransactions',{address:linked.address,limit:10,archival:true});
      if(!Array.isArray(history)||history.length>10)throw Error();
    }catch{return {...linked,transactions:null,activityError:'Recent transactions are temporarily unavailable. Your balance is shown above.'};}
    const amount = v => typeof v === 'string' && /^\d{1,40}$/.test(v) ? BigInt(v) : 0n;
    const transactions = history.map(tx => {
      const incoming = amount(tx.in_msg?.value),
        outgoing = (Array.isArray(tx.out_msgs) ? tx.out_msgs : []).reduce((sum, m) => sum + amount(m.value), 0n);
      let storageConsumed=false;
      try{const d=loadTransaction(Cell.fromBase64(tx.data).beginParse()).description;storageConsumed=incoming>0n&&d.type==='generic'&&d.computePhase.type==='skipped'&&d.computePhase.reason==='no-gas'&&d.storagePhase?.storageFeesCollected===incoming;}catch{}
      return {
        storageConsumed,
        hash: typeof tx.transaction_id?.hash === 'string' ? tx.transaction_id.hash.slice(0, 100) : '',
        timestamp: Number.isSafeInteger(tx.utime) ? tx.utime * 1000 : null,
        direction: outgoing > 0n ? 'sent' : incoming > 0n ? 'received' : 'activity',
        amount: fromNano(outgoing > 0n ? outgoing : incoming),
        fee: fromNano(amount(tx.fee))
      };
    });
    const value = {
      ...linked,
      transactions,
      updatedAt: linked.updatedAt
    };
    this.cache.set(uid, {
      address: linked.address,
      expires: this.store.now() + 15000,
      value
    });
    if (this.cache.size > 500) this.cache.delete(this.cache.keys().next().value);
    return value;
  }
}
