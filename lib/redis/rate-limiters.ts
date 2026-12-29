import { RateLimiterRedis } from "rate-limiter-flexible";
import { redisClient } from "./redis";

export const apiLimiter = new RateLimiterRedis({
  storeClient: redisClient,
  useRedisPackage: true,    

  keyPrefix: "rate-limit:api",

  points: 100,
  duration: 60,
});