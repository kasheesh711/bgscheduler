CREATE TABLE "hiring_profile_cards" (
	"candidate_id" uuid PRIMARY KEY NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"canva_design_id" text,
	"canva_edit_url" text,
	"facts" jsonb,
	"error" text,
	"alerted_at" timestamp with time zone,
	"claimed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hiring_profile_cards" ADD CONSTRAINT "hiring_profile_cards_candidate_id_hiring_candidates_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."hiring_candidates"("id") ON DELETE cascade ON UPDATE no action;
