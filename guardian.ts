import * as dotenv from "dotenv";
dotenv.config();
import { ed25519 } from "@noble/curves/ed25519";
import { base58 } from "@scure/base";
import { ethers } from "ethers";
import { v4 as uuidv4 } from "uuid";

const CONFIG = {
  SYMBOL: "BTC-USD",
  PERPS_HTTP: "https://perps.standx.com",
  MONITOR_INTERVAL: 300, 
};

class Guardian {
  private tempPrivKey = ed25519.utils.randomSecretKey();
  private tempPubKey = ed25519.getPublicKey(this.tempPrivKey);
  public requestId = base58.encode(this.tempPubKey);
  public token: string = "";

  async login(wallet: ethers.Wallet) {
    const prepRes = await fetch(`https://api.standx.com/v1/offchain/prepare-signin?chain=bsc`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ address: wallet.address, requestId: this.requestId }),
    });
    const prepData: any = await prepRes.json();
    const signature = await wallet.signMessage(JSON.parse(Buffer.from(prepData.signedData.split(".")[1], "base64").toString()).message);
    const loginRes = await fetch(`https://api.standx.com/v1/offchain/login?chain=bsc`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ signature, signedData: prepData.signedData, expiresSeconds: 604800 }),
    });
    const loginData: any = await loginRes.json();
    this.token = loginData.token;
    console.log(`🛡️ 守护者就绪: ${wallet.address}`);
  }

  async monitorAndClose() {
    console.log("🚀 实时监控已开启...");
    while (true) {
      try {
        const res = await fetch(`${CONFIG.PERPS_HTTP}/api/query_positions?symbol=${CONFIG.SYMBOL}`, {
          headers: { "Authorization": `Bearer ${this.token}` }
        });
        const posList: any = await res.json();
        
        // 针对你发回的结构: 直接判断数组第一个元素
        if (Array.isArray(posList) && posList.length > 0) {
          const pos = posList[0];
          const qty = parseFloat(pos.qty || 0);

          if (Math.abs(qty) > 0) {
            console.log(`\n🚨 捕获成交！仓位: ${qty} BTC. 启动紧急平仓...`);

            // 1. 强制撤销该交易对所有挂单
            const ordRes = await fetch(`${CONFIG.PERPS_HTTP}/api/query_open_orders?symbol=${CONFIG.SYMBOL}`, {
              headers: { "Authorization": `Bearer ${this.token}` }
            });
            const orders: any = await ordRes.json();
            const list = orders.result || orders;
            if (Array.isArray(list)) {
                for (const o of list) {
                    const cPayload = JSON.stringify({ order_id: o.id });
                    await fetch(`${CONFIG.PERPS_HTTP}/api/cancel_order`, {
                        method: "POST", headers: this.getSignedHeaders(cPayload), body: cPayload
                    });
                }
                console.log("🧹 挂单已清空");
            }

            // 2. 发送反向市价单
            const side = qty > 0 ? "sell" : "buy";
            const closePayload = JSON.stringify({
              symbol: CONFIG.SYMBOL,
              side: side,
              order_type: "market",
              qty: Math.abs(qty).toString(),
              reduce_only: true
            });

            const closeRes = await fetch(`${CONFIG.PERPS_HTTP}/api/new_order`, {
              method: "POST", headers: this.getSignedHeaders(closePayload), body: closePayload
            });

            if (closeRes.status === 200) {
              console.log(`✅ 平仓完成: ${side} ${Math.abs(qty)}`);
            } else {
              console.log(`❌ 平仓请求被拒绝: ${closeRes.status}`);
            }
          } else {
            process.stdout.write(".");
          }
        }
      } catch (e: any) {
        console.error("\n监控异常:", e.message);
      }
      await new Promise(r => setTimeout(r, CONFIG.MONITOR_INTERVAL));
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
      "x-request-sign-version": "v1"
    };
  }
}

async function main() {
  const wallet = new ethers.Wallet(process.env.WALLET_PRIVATE_KEY!);
  const g = new Guardian();
  await g.login(wallet);
  g.monitorAndClose();
}
main();