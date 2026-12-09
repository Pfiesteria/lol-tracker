// Seeds the smoke test's database (scripts/smoke.sh): the tracked account
// and four games, stored unparsed so that the API's startup reparse job
// builds them. Takes the database from SEED_DATABASE_URL only, so it can't
// write to the development database by accident.
import { PrismaClient } from '@repo/db';
import { storeUnparsedGames } from './fixtures/games';

async function main() {
  const url = process.env.SEED_DATABASE_URL;
  if (!url) throw new Error('Set SEED_DATABASE_URL');

  const prisma = new PrismaClient({ datasources: { db: { url } } });
  try {
    if ((await prisma.riotAccount.count()) > 0) {
      throw new Error('The database already has accounts; not seeding');
    }
    const account = await storeUnparsedGames(prisma);
    console.log(`Seeded account ${account.id} with 4 games`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
