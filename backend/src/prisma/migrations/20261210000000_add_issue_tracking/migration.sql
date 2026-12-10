-- AlterTable
ALTER TABLE "User" ADD COLUMN "trackingSince" TIMESTAMP(3);

-- CreateEnum
CREATE TYPE "WorkStatus" AS ENUM ('TODO', 'IN_PROGRESS', 'DONE');

-- CreateTable
CREATE TABLE "IssueView" (
    "userId" TEXT NOT NULL,
    "issueKey" TEXT NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "IssueView_pkey" PRIMARY KEY ("userId","issueKey")
);

-- CreateTable
CREATE TABLE "IssueWorkStatus" (
    "issueKey" TEXT NOT NULL,
    "status" "WorkStatus" NOT NULL,
    "userId" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "IssueWorkStatus_pkey" PRIMARY KEY ("issueKey")
);

-- CreateIndex
CREATE INDEX "IssueWorkStatus_userId_idx" ON "IssueWorkStatus"("userId");

-- AddForeignKey
ALTER TABLE "IssueView" ADD CONSTRAINT "IssueView_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IssueWorkStatus" ADD CONSTRAINT "IssueWorkStatus_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
