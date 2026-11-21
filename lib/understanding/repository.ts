import { eq, sql } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { repos } from "@/lib/db/schema";

export async function findRepository(owner: string, name: string) {
  const [repo] = await db.select().from(repos)
    .where(sql`lower(${repos.owner}) = ${owner.trim().toLowerCase()} AND lower(${repos.name}) = ${name.trim().toLowerCase()}`)
    .limit(1);
  return repo;
}

export async function findRepositoryById(id: number) {
  const [repo] = await db.select().from(repos).where(eq(repos.id, id));
  return repo;
}
