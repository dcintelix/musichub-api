-- DropIndex
DROP INDEX "MusicianProfile_visibility_idx";

-- CreateIndex
CREATE INDEX "MusicianGenre_genreId_userId_idx" ON "MusicianGenre"("genreId", "userId");

-- CreateIndex
CREATE INDEX "MusicianInstrument_instrumentId_userId_idx" ON "MusicianInstrument"("instrumentId", "userId");

-- CreateIndex
CREATE INDEX "MusicianProfession_professionId_userId_idx" ON "MusicianProfession"("professionId", "userId");

-- CreateIndex
CREATE INDEX "MusicianProfile_visibility_createdAt_id_idx" ON "MusicianProfile"("visibility", "createdAt", "id");

-- CreateIndex
CREATE INDEX "VerificationRecord_userId_status_idx" ON "VerificationRecord"("userId", "status");
