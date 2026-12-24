import { createSupabaseAuthServerClient } from "@/lib/supabase/auth-server";
import type { StockMovementReason } from "@/lib/domain/inventory";
import { readAllPages } from "./pagination";

export interface Product {
  id: string;
  sku: string;
  name: string;
  description: string | null;
  pricePaise: number;
  stockQuantity: number;
  reorderLevel: number;
  isActive: boolean;
}

interface Movement {
  id: string;
  productId: string;
  reason: StockMovementReason;
  delta: number;
  note: string | null;
  createdAt: string;
}

export interface Inventory {
  products: Product[];
  movements: Movement[];
}

export async function readInventory(): Promise<Inventory | null> {
  try {
    const client = await createSupabaseAuthServerClient();
    if (!client) return null;
    const [products, recent] = await Promise.all([
      readAllPages<Product>((offset, limit) =>
        client
          .from("products")
          .select(
            "id,sku,name,description,pricePaise:price_paise,stockQuantity:stock_quantity,reorderLevel:reorder_level,isActive:is_active",
          )
          .order("name")
          .order("id")
          .range(offset, offset + limit - 1),
      ),
      client
        .from("stock_movements")
        .select("id,productId:product_id,reason,delta,note,createdAt:created_at")
        .order("created_at", { ascending: false })
        .order("id")
        .limit(25),
    ]);
    if (!products || recent.error || !recent.data) return null;
    return { products, movements: recent.data as Movement[] };
  } catch {
    return null;
  }
}

export type InventoryChange =
  | {
      kind: "product";
      id?: string;
      sku: string;
      name: string;
      description: string | null;
      price: number;
      reorderLevel: number;
      isActive: boolean;
    }
  | {
      kind: "movement";
      id: string;
      movementId: string;
      delta: number;
      reason: StockMovementReason;
      note: string | null;
    };

export async function writeInventory(change: InventoryChange) {
  try {
    const client = await createSupabaseAuthServerClient();
    if (!client) return "unavailable";
    if (change.kind === "movement") {
      const { error } = await client.rpc("apply_stock_movement", {
        p_product_id: change.id,
        p_movement_id: change.movementId,
        p_delta: change.delta,
        p_reason: change.reason,
        p_note: change.note,
      });
      if (!error) return "saved";
      if (error.code === "23514") return "stock";
      if (error.code === "P0002") return "notFound";
      if (error.code === "23505") return "duplicate";
      return "unavailable";
    }
    const values = {
      sku: change.sku,
      name: change.name,
      description: change.description,
      price_paise: change.price,
      reorder_level: change.reorderLevel,
      is_active: change.isActive,
    };
    const table = client.from("products");
    const query = change.id ? table.update(values).eq("id", change.id) : table.insert(values);
    const { data, error } = await query.select("id").maybeSingle();
    if (error) return error.code === "23505" ? "duplicate" : "unavailable";
    return data ? "saved" : "notFound";
  } catch {
    return "unavailable";
  }
}
