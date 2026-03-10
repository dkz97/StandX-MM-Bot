import * as dotenv from "dotenv";
dotenv.config();
import { ed25519 } from "@noble/curves/ed25519";
import { base58 } from "@scure/base";
import { ethers } from "ethers";
import WebSocket from "ws";
import { v4 as uuidv4 } from "uuid";

/**
 * ==========================================
 * ⚙️ 核心参数调节区 (请根据交易风格微调)
 * ==========================================
 */
const CONFIG = {
  // 1. 基础设置
  SYMBOL: "BTC-USD",            // 交易对名称
  LEVERAGE: 20,                 // 使用杠杆倍数 (建议不超过 10)

  // 2. 挂单价格策略
  ORDER_OFFSET: 0.0019,         // 挂单偏离率 (0.0008 = 0.08%)。基于现价，买单-0.08%，卖单+0.08%
  CANCEL_DIFF_LIMIT: 0.0005,    // 重新对齐阈值 (0.01%)。价格波动超过此比例时，会撤旧单挂新单

  // 3. 仓位与资金管理
  POSITION_RATIO: 0.8,          // 购买力占用率 (0.8 = 80%)。指单边挂单占用总购买力的比例
  STOP_LOSS_RATIO: 0.001,        // 🚨 风险熔断 (0.05 = 5%)。若总权益相对于启动时亏损 5%，脚本自动撤单并自杀停止

  // 4. 波动率风控 (避雷针)
  VOLATILITY_WINDOW: 5,        // 价格观测窗口。记录最近 10 次价格变动
  VOLATILITY_THRESHOLD: 0.0003, // 波动率阈值 (0.0005 = 0.05%)。若窗口内价格波动过大，脚本暂停挂单

  // 5. 接口与精度 (StandX 官方定义)
  PERPS_HTTP: "https://perps.standx.com",
  WS_STREAM: "wss://perps.standx.com/ws-stream/v1",
  PRICE_DECIMALS: 2,            // 价格小数点 (BTC 通常为 2)
  QTY_DECIMALS: 4,              // 数量小数点 (BTC 通常为 4)
  STRATEGY_INTERVAL: 500,      // 策略轮询频率 (1000ms = 1秒)

  // 6. 运行状态缓存 (请勿修改)
  INITIAL_BALANCE: 0,           // 初始资产锚点
};

// 价格历史缓存
let priceHistory: number[] = [];

/**
 * 数学工具：计算相对波动率
 */
function getVolatility(prices: number[]): number {
  if (prices.length < 2) return 0;
  const mean = prices.reduce((a, b) => a + b) / prices.length;
  const variance = prices.map(x => Math.pow(x - mean, 2)).reduce((a, b) => a + b) / prices.length;
  return Math.sqrt(variance) / mean; // 返回标准差系数
}

function formatDecimal(num: number, decimals: number): string {
  const multiplier = Math.pow(10, decimals);
  return (Math.floor(num * multiplier) / multiplier).toFixed(decimals);
}

class StandXMaker {
  private tempPrivKey = ed25519.utils.randomSecretKey();
  private tempPubKey = ed25519.getPublicKey(this.tempPrivKey);
  public requestId = base58.encode(this.tempPubKey);
  public sessionId = uuidv4();
  public token: string = "";
  public currentPrice: number = 0;
  public balance: number = 0;
  public openOrders: any[] = [];
  private isProcessing: boolean = false;

  async login(wallet: ethers.Wallet) {
    console.log(`🔑 正在登录钱包: ${wallet.address}...`);
    try {
      const prepRes = await fetch(`https://api.standx.com/v1/offchain/prepare-signin?chain=bsc`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address: wallet.address, requestId: this.requestId }),
      });
      const prepData: any = await prepRes.json();
      const payload = JSON.parse(Buffer.from(prepData.signedData.split(".")[1], "base64").toString());
      const signature = await wallet.signMessage(payload.message);

      const loginRes = await fetch(`https://api.standx.com/v1/offchain/login?chain=bsc`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ signature, signedData: prepData.signedData, expiresSeconds: 604800 }),
      });
      const loginData: any = await loginRes.json();
      this.token = loginData.token;
      console.log("✅ 登录成功！Maker 策略与风控系统已就绪。");
    } catch (e: any) {
      console.error(`❌ 登录异常: ${e.message}`);
      process.exit(1);
    }
  }

  async syncData() {
    try {
      const res = await fetch(`${CONFIG.PERPS_HTTP}/api/query_balance`, {
        headers: { "Authorization": `Bearer ${this.token}` }
      });
      const data: any = await res.json();
      const root = data?.result || data?.data || data;
      // 修正：直接读取权益字段
      this.balance = parseFloat(root.equity || root.cross_available || 0);

      const ordRes = await fetch(`${CONFIG.PERPS_HTTP}/api/query_open_orders?symbol=${CONFIG.SYMBOL}`, {
        headers: { "Authorization": `Bearer ${this.token}` }
      });
      const ordData: any = await ordRes.json();
      this.openOrders = ordData?.result || [];
    } catch (e) { }
  }

  async executeStrategy() {
    if (this.isProcessing) return;
    this.isProcessing = true;

    try {
      // 更新价格历史
      if (this.currentPrice > 0) {
        priceHistory.push(this.currentPrice);
        if (priceHistory.length > CONFIG.VOLATILITY_WINDOW) priceHistory.shift();
      }

      await this.syncData();
      if (this.currentPrice <= 0 || this.balance <= 0) return;

      // --- 1. 初始化初始本金 ---
      if (CONFIG.INITIAL_BALANCE === 0) {
        CONFIG.INITIAL_BALANCE = this.balance;
        console.log(`📊 记录初始权益: ${this.balance.toFixed(2)} DUSD`);
      }

      // --- 2. 风险熔断检测 (整体回撤保护) ---
      const lossRatio = (CONFIG.INITIAL_BALANCE - this.balance) / CONFIG.INITIAL_BALANCE;
      if (lossRatio >= CONFIG.STOP_LOSS_RATIO) {
        console.error(`\n🚨 [熔断] 回撤 ${(lossRatio * 100).toFixed(2)}% 超标！紧急停止脚本并清理挂单...`);
        for (const order of this.openOrders) {
          await fetch(`${CONFIG.PERPS_HTTP}/api/cancel_order`, {
            method: "POST", headers: this.getSignedHeaders(JSON.stringify({ order_id: order.id })),
            body: JSON.stringify({ order_id: order.id })
          });
        }
        process.exit(1);
      }

      // --- 3. 波动率检测 (行情避雷) ---
      const vol = getVolatility(priceHistory);
      if (vol > CONFIG.VOLATILITY_THRESHOLD) {
        process.stdout.write(`\r⚠️ 市场剧烈波动 (${(vol * 100).toFixed(3)}%)，已暂停新挂单以避险...          `);
        return;
      }

      // --- 4. 计算目标单量与状态打印 ---
      const targetQty = formatDecimal((this.balance * CONFIG.LEVERAGE * (CONFIG.POSITION_RATIO / 2)) / this.currentPrice, CONFIG.QTY_DECIMALS);
      process.stdout.write(`\r[${new Date().toLocaleTimeString()}] 💹 ${this.currentPrice.toFixed(2)} | 💰 权益: ${this.balance.toFixed(2)} | 波动率: ${(vol * 100).toFixed(3)}% `);

      // --- 5. 检查并纠偏现有挂单 ---
      const cancelPromises: Promise<any>[] = [];
      const ordersToCancel: any[] = [];

      for (const order of this.openOrders) {
        const diff = Math.abs((parseFloat(order.price) - this.currentPrice) / this.currentPrice);
        const orderQty = order.qty || order.position_size;

        if (Math.abs(diff - CONFIG.ORDER_OFFSET) > CONFIG.CANCEL_DIFF_LIMIT || orderQty !== targetQty) {
          const payload = JSON.stringify({ order_id: order.id });
          // 收集所有撤单请求
          cancelPromises.push(
            fetch(`${CONFIG.PERPS_HTTP}/api/cancel_order`, {
              method: "POST",
              headers: this.getSignedHeaders(payload),
              body: payload
            })
          );
          ordersToCancel.push(order.id);
        }
      }
      // 并发执行所有撤单请求，等待全部完成
      if (cancelPromises.length > 0) {
        await Promise.allSettled(cancelPromises);
        // 所有撤单请求完成后，再更新列表
        this.openOrders = this.openOrders.filter(o => !ordersToCancel.includes(o.id));
      }

      // --- 6. 重新挂单 (只允许 ALO 模式，确保只做 Maker) ---
      const hasBuy = this.openOrders.some(o => o.side === "buy");
      const hasSell = this.openOrders.some(o => o.side === "sell");

      if (!hasBuy && parseFloat(targetQty) > 0) {
        const p = formatDecimal(this.currentPrice * (1 - CONFIG.ORDER_OFFSET), CONFIG.PRICE_DECIMALS);
        const body = JSON.stringify({ symbol: CONFIG.SYMBOL, side: "buy", order_type: "limit", qty: targetQty, price: p, time_in_force: "alo", reduce_only: false });
        fetch(`${CONFIG.PERPS_HTTP}/api/new_order`, { method: "POST", headers: this.getSignedHeaders(body), body });
      }

      if (!hasSell && parseFloat(targetQty) > 0) {
        const p = formatDecimal(this.currentPrice * (1 + CONFIG.ORDER_OFFSET), CONFIG.PRICE_DECIMALS);
        const body = JSON.stringify({ symbol: CONFIG.SYMBOL, side: "sell", order_type: "limit", qty: targetQty, price: p, time_in_force: "alo", reduce_only: false });
        await fetch(`${CONFIG.PERPS_HTTP}/api/new_order`, { method: "POST", headers: this.getSignedHeaders(body), body });
      }

    } catch (e) {
    } finally {
      this.isProcessing = false;
    }
  }

  getSignedHeaders(payloadStr: string) {
    const timestamp = Date.now();
    const xRequestId = uuidv4();
    const signature = ed25519.sign(Buffer.from(`v1,${xRequestId},${timestamp},${payloadStr}`, "utf-8"), this.tempPrivKey);
    return {
      "Content-Type": "application/json", "Authorization": `Bearer ${this.token}`,
      "x-request-id": xRequestId, "x-request-timestamp": timestamp.toString(),
      "x-request-signature": Buffer.from(signature).toString("base64"),
      "x-request-sign-version": "v1", "x-session-id": this.sessionId
    };
  }

  initWebSockets() {
    const ws = new WebSocket(CONFIG.WS_STREAM);
    ws.on("open", () => ws.send(JSON.stringify({ subscribe: { channel: "price", symbol: CONFIG.SYMBOL } })));
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.channel === "price") this.currentPrice = parseFloat(msg.data.mark_price);
    });
    ws.on("close", () => setTimeout(() => this.initWebSockets(), 3000));
  }
}

async function main() {
  const wallet = new ethers.Wallet(process.env.WALLET_PRIVATE_KEY!);
  const bot = new StandXMaker();
  await bot.login(wallet);
  bot.initWebSockets();
  setInterval(() => bot.executeStrategy(), CONFIG.STRATEGY_INTERVAL);
}
main();