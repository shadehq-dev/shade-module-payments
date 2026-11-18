CREATE TABLE "payments_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" text NOT NULL,
	"reference" text NOT NULL,
	"amount_cents" integer NOT NULL,
	"refunded_cents" integer DEFAULT 0 NOT NULL,
	"currency" text DEFAULT 'EUR' NOT NULL,
	"description" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"provider" text NOT NULL,
	"mode" text NOT NULL,
	"provider_payment_id" text,
	"checkout_url" text,
	"idempotency_key" text NOT NULL,
	"paid_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payments_payments_provider_payment_id_unique" UNIQUE("provider_payment_id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "payments_payments_source_idempotency_key_idx" ON "payments_payments" USING btree ("source","idempotency_key");--> statement-breakpoint
CREATE INDEX "payments_payments_source_reference_idx" ON "payments_payments" USING btree ("source","reference");--> statement-breakpoint
CREATE INDEX "payments_payments_created_at_idx" ON "payments_payments" USING btree ("created_at");