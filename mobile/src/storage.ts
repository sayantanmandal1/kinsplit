import * as SecureStore from "expo-secure-store";
import * as Crypto from "expo-crypto";
import type { Group, GroupDetail, User } from "@kinsplit/shared";

const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
export const saveToken = (token: string) => SecureStore.setItemAsync("ks_token", token, options);
export const readToken = () => SecureStore.getItemAsync("ks_token", options);
export interface Cache { user: User; groups: Group[]; detail: GroupDetail | null; savedAt: string }
interface Manifest { generation: string; chunks: number }
const manifestKey = "ks_cache_manifest";
const generationsKey = "ks_cache_generations";
async function generations(): Promise<Manifest[]> {
  const raw = await SecureStore.getItemAsync(generationsKey, options);
  return raw ? JSON.parse(raw) : [];
}
function uniqueGenerations(values: Manifest[]): Manifest[] {
  return [...new Map(values.map(value => [value.generation, value])).values()];
}
async function manifest(): Promise<Manifest | null> {
  const raw = await SecureStore.getItemAsync(manifestKey, options);
  return raw ? JSON.parse(raw) : null;
}
async function deleteGeneration(value: Manifest) {
  for (let i = 0; i < value.chunks; i++) await SecureStore.deleteItemAsync(`ks_cache_${value.generation}_${i}`, options);
}
export async function saveCache(cache: Cache) {
  const raw = JSON.stringify(cache);
  const characters = Array.from(raw);
  const previous = await manifest();
  const next = { generation: Crypto.randomUUID(), chunks: Math.ceil(characters.length / 400) };
  if (next.chunks > 1500) throw new Error("This trip is too large for the encrypted offline cache. Online access is still available.");
  const tracked = uniqueGenerations([...(await generations()), ...(previous ? [previous] : []), next]);
  // Keep a cleanup journal before writing chunks, including interrupted generations.
  await SecureStore.setItemAsync(generationsKey, JSON.stringify(tracked), options);
  // SECURITY_NOTE: financial data stays in OS-protected storage, never plain AsyncStorage.
  for (let i = 0; i < next.chunks; i++) {
    await SecureStore.setItemAsync(`ks_cache_${next.generation}_${i}`, characters.slice(i * 400, (i + 1) * 400).join(""), options);
  }
  await SecureStore.setItemAsync(manifestKey, JSON.stringify(next), options);
  for (const old of tracked.filter(value => value.generation !== next.generation)) await deleteGeneration(old);
  await SecureStore.setItemAsync(generationsKey, JSON.stringify([next]), options);
}
export async function readCache(): Promise<Cache | null> {
  const current = await manifest();
  if (!current) return null;
  const chunks: string[] = [];
  for (let i = 0; i < current.chunks; i++) {
    const chunk = await SecureStore.getItemAsync(`ks_cache_${current.generation}_${i}`, options);
    if (chunk === null) throw new Error("The offline cache is incomplete. Reconnect to reload your trip.");
    chunks.push(chunk);
  }
  return JSON.parse(chunks.join(""));
}
export async function clearStorage() {
  // Revoke local identity first, even if later cache cleanup fails.
  await SecureStore.deleteItemAsync("ks_token", options);
  const current = await manifest();
  const tracked = uniqueGenerations([...(await generations()), ...(current ? [current] : [])]);
  await SecureStore.deleteItemAsync(manifestKey, options);
  for (const value of tracked) await deleteGeneration(value);
  await SecureStore.deleteItemAsync(generationsKey, options);
}
