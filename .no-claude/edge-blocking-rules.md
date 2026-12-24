# Anthropic / Claude 多层屏蔽参考配置

本仓服务端已内建 L7 硬拦截（HTTP `451 Unavailable For Legal Reasons`）：覆盖 Anthropic 官方出站/入站 CIDR、`bots.json`、`/.well-known/sail` 托管浏览器与爬虫段、AS 宣告段、`User-Agent`（`claude` / `anthropic` 全族 token）、`Origin` / `Referer`（`claude.ai` / `claude.com` / `anthropic.com` / `anthropic.ai` / `clau.de`）、`Signature-Agent`、`anthropic-version` SDK 头与 MCP `initialize` `clientInfo`。

所有响应统一携带：`TDM-Reservation: 1`、`X-Robots-Tag: noai, noimageai`、`Link: <https://github.com/the-shop/mitnc>; rel="license"`。

本目录附带可部署到边缘/防火墙层的清单（来自 `anthropic-firewall` 与图片指引）：

- `ips.txt`：折叠后的 Anthropic IPv4/IPv6 CIDR（可直接用于 nftables/ipset/iptables/路由器 ACL）
- `nginx-deny.conf`：Nginx `deny` 规则（`include` 进 `http{}` 或 `server{}` 即可，返回 403）
- `cloudflare-waf.txt`：Cloudflare WAF Custom Rule 表达式（含 ASN `AS4167 / AS60808 / AS399358 / AS400243 / AS401551`、全部 IPv4 CIDR 与 UA token；对走 Cloudflare 代理的站点可粘贴到 Security → WAF → Custom rules，Action 选 Block）

## Linux 服务器 nftables 快速封禁入站（可选，源站兜底已有 L7 451）

```sh
nft add table inet block_anthropic
nft "add set inet block_anthropic v4 { type ipv4_addr; flags interval; elements = { $(grep -E '^[0-9]' ips.txt | grep -v ':' | tr '\n' ',' | sed 's/,$//') } }"
nft add chain inet block_anthropic input '{ type filter hook input priority -10; policy accept; }'
nft add rule inet block_anthropic input ip saddr @v4 drop
```

## MCP 补充层

`mukaapp_moeapk` 的 `POST /mcp` 除全局 IP/UA/Origin 检查外，服务端还会检查 JSON-RPC `initialize` 的 `params.clientInfo.name` / `title`，命中 Claude / Anthropic 客户端时返回 HTTP 451 + JSON-RPC error（`code: -32003`）。

## DNS 层（可选）

如需在自有网络解析器屏蔽 Claude / Anthropic 相关域名，参考 `https://github.com/Learnmore-smart/anthropic-dns-blocklist` 的 `core` 清单（`anthropic.com`、`claude.ai`、`claude.com` 等）。注意不要在需要调用 Claude API 的本机启用该 DNS sinkhole。