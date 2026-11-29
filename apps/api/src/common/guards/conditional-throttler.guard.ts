import { Injectable, type ExecutionContext } from "@nestjs/common";
import { ThrottlerGuard } from "@nestjs/throttler";
import { clientIp } from "../client-ip";

/**
 * Rate limiting is a production concern. Outside production (dev, test, e2e) we
 * skip it entirely so local DX and the test suite aren't throttled; in
 * production it behaves as a normal ThrottlerGuard (still honouring @SkipThrottle).
 */
@Injectable()
export class ConditionalThrottlerGuard extends ThrottlerGuard {
  protected override async shouldSkip(context: ExecutionContext): Promise<boolean> {
    if (process.env.NODE_ENV !== "production") return true;
    return super.shouldSkip(context);
  }

  /**
   * One bucket per real visitor. The default tracker is `req.ip`, which on
   * cPanel/Passenger is the local proxy for everyone (see client-ip.ts).
   */
  protected override async getTracker(req: Record<string, any>): Promise<string> {
    return clientIp(req);
  }
}
