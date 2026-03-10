# StandX 做市机器人

一个用于 StandX 永续合约交易所的自动化做市机器人，支持双向挂单、自动纠偏和风险熔断功能。

## 📋 目录

- [功能特性](#功能特性)
- [环境要求](#环境要求)
- [快速开始](#快速开始)
- [配置说明](#配置说明)
- [运行方式](#运行方式)
- [安全注意事项](#安全注意事项)
- [常见问题](#常见问题)

## ✨ 功能特性

- 🔄 **双向挂单**：自动在买卖两侧挂限价单，赚取 Maker 手续费
- 📊 **实时价格监控**：通过 WebSocket 获取实时市场价格
- 🎯 **自动纠偏**：价格变动时自动撤销旧单并重新挂单
- 🛡️ **风险熔断**：当亏损超过设定阈值时自动停止交易
- 🔐 **安全认证**：使用 Ed25519 签名确保 API 请求安全

## 🔧 环境要求

### 基础环境

- **Node.js**: 版本 **18.0.0** 或更高（推荐使用 LTS 版本）
- **npm**: Node.js 自带，或使用 `yarn` / `pnpm`

### 检查 Node.js 版本

```bash
node -v
```

如果版本低于 18.0.0，请前往 [Node.js 官网](https://nodejs.org/) 下载最新版本。

## 🚀 快速开始

### 步骤 1: 克隆或下载项目

```bash
# 如果是从 Git 仓库克隆
git clone <repository-url>
cd standx

# 或者直接下载项目文件到本地文件夹
```

### 步骤 2: 安装依赖

```bash
npm install
```

这将自动安装所有必需的依赖包：
- `dotenv` - 环境变量管理
- `@noble/curves` - Ed25519 曲线加密
- `@scure/base` - Base58 编码
- `ethers` - 以太坊钱包和签名
- `ws` - WebSocket 客户端
- `uuid` - 唯一 ID 生成
- `tsx` / `ts-node` - TypeScript 运行工具

### 步骤 3: 配置环境变量

在项目根目录创建 `.env` 文件：

```bash
# Windows 用户
copy .env.example .env

# Mac/Linux 用户
cp .env.example .env
```

编辑 `.env` 文件，填入你的钱包私钥：

```env
WALLET_PRIVATE_KEY=你的钱包私钥（不需要0x前缀）
```

**⚠️ 重要安全提示**：
- 私钥前不需要加 `0x` 前缀
- 不要将 `.env` 文件提交到 Git 仓库
- 不要分享你的私钥给任何人

### 步骤 4: 运行程序

#### 方式一：使用 npm start（推荐）

```bash
npm start
```

#### 方式二：使用 tsx 直接运行

```bash
npx tsx index.ts
```

#### 方式三：运行守护者程序（可选）

守护者程序用于监控仓位并自动平仓：

```bash
npx tsx guardian.ts
```

## ⚙️ 配置说明

在 `index.ts` 文件的 `CONFIG` 对象中可以调整以下参数：

```typescript
const CONFIG = {
  // 交易对设置
  SYMBOL: "BTC-USD",            // 交易对名称
  
  // 杠杆与挂单设置
  LEVERAGE: 10,                 // 杠杆倍数（建议 5-10）
  ORDER_OFFSET: 0.0008,         // 挂单偏离率（0.08%）
  CANCEL_DIFF_LIMIT: 0.0001,    // 撤单阈值（0.01%）
  
  // 资金管理
  POSITION_RATIO: 0.8,          // 资金利用率（80%）
  STOP_LOSS_RATIO: 0.05,        // 风险熔断阈值（5%）
  
  // 系统参数（一般不需要修改）
  PERPS_HTTP: "https://perps.standx.com",
  WS_STREAM: "wss://perps.standx.com/ws-stream/v1",
  PRICE_DECIMALS: 2,            // 价格精度
  QTY_DECIMALS: 4,              // 数量精度
  STRATEGY_INTERVAL: 1000,      // 刷新频率（毫秒）
};
```

### 参数详解

| 参数 | 说明 | 建议值 |
|------|------|--------|
| `SYMBOL` | 交易对名称 | `BTC-USD`, `ETH-USD` 等 |
| `LEVERAGE` | 杠杆倍数 | 5-10（根据风险承受能力调整） |
| `ORDER_OFFSET` | 挂单偏离率 | 0.0008（0.08%）表示在现价上下 0.08% 挂单 |
| `CANCEL_DIFF_LIMIT` | 撤单阈值 | 0.0001（0.01%）当价格移动超过此值时撤单 |
| `POSITION_RATIO` | 资金利用率 | 0.8（80%）单边挂单占用资金比例 |
| `STOP_LOSS_RATIO` | 风险熔断 | 0.05（5%）亏损超过此比例时自动停止 |

## 🔐 安全注意事项

### 1. 私钥安全

- ✅ **正确做法**：将私钥存储在 `.env` 文件中，并确保该文件在 `.gitignore` 中
- ❌ **错误做法**：将私钥硬编码在代码中或提交到 Git 仓库

### 2. 环境变量文件

项目已包含 `.gitignore` 文件，确保 `.env` 不会被提交。如果使用 Git，请检查：

```bash
git status
```

确保 `.env` 文件不在待提交列表中。

### 3. 网络安全

- 代码使用 Ed25519 签名，私钥不会在网络传输中暴露
- 所有 API 请求都经过签名验证
- 登录时只传输签名，不传输原始私钥

### 4. 资金安全

- 建议使用专门的交易账户，不要使用主钱包
- 设置合理的 `STOP_LOSS_RATIO` 防止过度亏损
- 定期检查账户余额和挂单状态

## ❓ 常见问题

### Q1: 提示 "Cannot find module 'dotenv'"

**解决方案**：运行 `npm install` 安装所有依赖。

### Q2: 提示 "WALLET_PRIVATE_KEY is not defined"

**解决方案**：
1. 检查是否创建了 `.env` 文件
2. 确认 `.env` 文件中的私钥格式正确（不需要 `0x` 前缀）
3. 确认 `.env` 文件在项目根目录

### Q3: 登录失败

**可能原因**：
- 私钥格式错误
- 网络连接问题
- StandX API 服务异常

**解决方案**：
- 检查私钥是否正确
- 检查网络连接
- 查看控制台错误信息

### Q4: 如何停止程序

在终端中按 `Ctrl + C`（Mac/Linux）或 `Ctrl + Break`（Windows）停止程序。

### Q5: 程序运行后没有挂单

**可能原因**：
- 账户余额不足
- 价格数据未正确获取
- API 权限问题

**解决方案**：
- 检查账户余额
- 查看控制台日志确认价格是否更新
- 检查 API token 是否有效

### Q6: 如何修改交易对

编辑 `index.ts` 文件中的 `CONFIG.SYMBOL` 参数，例如：

```typescript
SYMBOL: "ETH-USD",  // 改为 ETH-USD
```

## 📝 项目结构

```
standx/
├── index.ts          # 主程序（做市机器人）
├── guardian.ts       # 守护者程序（自动平仓）
├── package.json      # 项目配置和依赖
├── .env              # 环境变量（需要自己创建）
├── .env.example      # 环境变量模板
├── .gitignore        # Git 忽略文件
└── README.md         # 本文件
```

## 🔄 更新日志

### v1.0.0
- 初始版本发布
- 支持双向挂单
- 支持自动纠偏
- 支持风险熔断

## 📞 技术支持

如遇到问题，请检查：
1. Node.js 版本是否符合要求
2. 所有依赖是否已正确安装
3. `.env` 文件配置是否正确
4. 网络连接是否正常

## ⚠️ 免责声明

本程序仅供学习和研究使用。使用本程序进行交易存在资金损失风险，请谨慎使用。开发者不对任何因使用本程序导致的资金损失负责。

---

**祝交易顺利！** 🚀
