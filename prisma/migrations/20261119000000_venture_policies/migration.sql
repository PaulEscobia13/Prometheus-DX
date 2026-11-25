ALTER TABLE "departments"
    ADD COLUMN "equity_policy" TEXT NOT NULL DEFAULT '',
    ADD COLUMN "contribution_policy" TEXT NOT NULL DEFAULT '',
    ADD COLUMN "financial_policy" TEXT NOT NULL DEFAULT '';
