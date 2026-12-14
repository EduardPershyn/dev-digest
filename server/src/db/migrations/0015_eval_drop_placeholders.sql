DROP TABLE "eval_runs" CASCADE;--> statement-breakpoint
ALTER TABLE "eval_cases" DROP COLUMN "input_files";--> statement-breakpoint
ALTER TABLE "eval_cases" DROP COLUMN "expected_output";