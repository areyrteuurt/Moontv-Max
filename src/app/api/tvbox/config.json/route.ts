/**
 * TVBox 订阅地址统一以 .json 结尾，部分 TVBox 客户端/电视盒子
 * 只识别以 .json 结尾的配置接口地址，否则会当成普通网页而不是订阅源。
 *
 * 这里直接复用 /api/tvbox/config 的处理逻辑，返回同样的 JSON 配置。
 * 老地址 /api/tvbox/config 继续保留，保证已有订阅不会失效。
 */
export const runtime = 'edge';

export { GET } from '../config/route';
