import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { ConfigModule } from "@nestjs/config";
import { ThrottlerModule } from "@nestjs/throttler";

import { buildConfig } from "./config/configuration";
import { validateEnv } from "./config/env.validation";
import { ConditionalThrottlerGuard } from "./common/guards/conditional-throttler.guard";
import { CommonModule } from "./common/common.module";
import { CoreModule } from "./core/core.module";
import { MetricsModule } from "./common/metrics/metrics.module";
import { PrismaModule } from "./prisma/prisma.module";
import { SchedulerModule } from "./modules/scheduler/scheduler.module";
import { ConsentModule } from "./modules/consent/consent.service";
import { PlanModule } from "./common/plan/plan.service";
import { HealthModule } from "./health/health.module";
import { AuthModule } from "./auth/auth.module";

import { WorkspacesModule } from "./modules/workspaces/workspaces.module";
import { OnboardingModule } from "./modules/onboarding/onboarding.module";
import { ChangelogModule } from "./modules/changelog/changelog.module";
import { FeedbackModule } from "./modules/feedback/feedback.module";
import { ContactsModule } from "./modules/contacts/contacts.module";
import { GroupsModule } from "./modules/groups/groups.module";
import { SegmentsModule } from "./modules/segments/segments.module";
import { FormsModule } from "./modules/forms/forms.module";
import { FunnelsModule } from "./modules/funnels/funnels.module";
import { SequencesModule } from "./modules/sequences/sequences.module";
import { AffiliatesModule } from "./modules/affiliates/affiliates.module";
import { CampaignsModule } from "./modules/campaigns/campaigns.module";
import { PostsModule } from "./modules/posts/posts.module";
import { CalendarModule } from "./modules/calendar/calendar.module";
import { AdminModule } from "./modules/admin/admin.module";
import { InboxModule } from "./modules/inbox/inbox.module";
import { MediaModule } from "./modules/media/media.module";
import { TemplatesModule } from "./modules/templates/templates.module";
import { AutomationsModule } from "./modules/automations/automations.module";
import { DesignsModule } from "./modules/designs/designs.module";
import { AnalyticsModule } from "./modules/analytics/analytics.module";
import { ConnectionsModule } from "./modules/connections/connections.module";
import { CredentialsModule } from "./modules/credentials/credentials.module";
import { IntegrationsModule } from "./modules/integrations/integrations.module";
import { GoogleModule } from "./modules/integrations/google/google.module";
import { MetaConnectModule } from "./modules/social/meta-connect";
import { NotificationsModule } from "./modules/notifications/notifications.module";
import { TeamModule } from "./modules/team/team.module";
import { TasksModule } from "./modules/tasks/tasks.module";
import { ReportsModule } from "./modules/reports/reports.module";
import { PaymentsModule } from "./modules/payments/payments.module";
import { AccessModule } from "./modules/access/access.module";
import { SampleDataModule } from "./modules/sample-data/sample-data.module";
import { DemoModule } from "./modules/demo/demo.module";
import { BrandModule } from "./modules/brand/brand.module";
import { ProductsModule } from "./modules/products/products.module";
import { PublisherModule } from "./modules/publisher/publisher.module";
import { AuditModule } from "./modules/audit/audit.module";
import { AiModule } from "./modules/ai/ai.module";
import { MessagingModule } from "./modules/messaging/messaging.module";
import { BillingModule } from "./modules/billing/billing.module";
import { WhatsappModule } from "./modules/whatsapp/whatsapp.module";
import { SocialModule } from "./modules/social/social.module";
import { ProvidersModule } from "./providers/providers.module";
import { PanelActivityModule } from "./modules/panel-activity/panel-activity.module";
import { PushModule } from "./modules/push/push.module";

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      validate: (raw) => buildConfig(validateEnv(raw)),
    }),
    // Global rate limit: 120 req/min per IP. Sensitive routes tighten this with
    // @Throttle(); the Stripe webhook opts out with @SkipThrottle().
    ThrottlerModule.forRoot([{ name: "default", ttl: 60_000, limit: 120 }]),
    CommonModule,
    CoreModule,
    PrismaModule,
    PlanModule,
    SchedulerModule,
    ConsentModule,
    AuthModule,
    PanelActivityModule,
    PushModule,
    HealthModule,
    MetricsModule,

    // Feature modules (one per @nv/domain service)
    WorkspacesModule,
    OnboardingModule,
    ChangelogModule,
    FeedbackModule,
    ContactsModule,
    GroupsModule,
    SegmentsModule,
    FormsModule,
    FunnelsModule,
    SequencesModule,
    AffiliatesModule,
    CampaignsModule,
    PostsModule,
    CalendarModule,
    InboxModule,
    AdminModule,
    MediaModule,
    TemplatesModule,
    AutomationsModule,
    DesignsModule,
    AnalyticsModule,
    ConnectionsModule,
    CredentialsModule,
    IntegrationsModule,
    GoogleModule,
    MetaConnectModule,
    NotificationsModule,
    TeamModule,
    TasksModule,
    ReportsModule,
    PaymentsModule,
    AccessModule,
    SampleDataModule,
    DemoModule,
    BrandModule,
    ProductsModule,
    PublisherModule,
    AuditModule,
    AiModule,
    MessagingModule,
    BillingModule,
    WhatsappModule,
    SocialModule,
    ProvidersModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: ConditionalThrottlerGuard }],
})
export class AppModule {}
