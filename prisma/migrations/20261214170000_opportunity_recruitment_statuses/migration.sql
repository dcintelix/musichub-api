ALTER TYPE "OpportunityApplicationStatus" ADD VALUE IF NOT EXISTS 'Reviewed';
ALTER TYPE "OpportunityApplicationStatus" ADD VALUE IF NOT EXISTS 'Shortlisted';
ALTER TYPE "OpportunityApplicationStatus" ADD VALUE IF NOT EXISTS 'AuditionInvited';
ALTER TYPE "OpportunityApplicationStatus" ADD VALUE IF NOT EXISTS 'InterviewInvited';
ALTER TYPE "OpportunityApplicationStatus" ADD VALUE IF NOT EXISTS 'InformationRequested';
ALTER TYPE "OpportunityApplicationStatus" ADD VALUE IF NOT EXISTS 'OfferExtended';
ALTER TYPE "OpportunityApplicationStatus" ADD VALUE IF NOT EXISTS 'OfferAccepted';
ALTER TYPE "OpportunityApplicationStatus" ADD VALUE IF NOT EXISTS 'OfferDeclined';
