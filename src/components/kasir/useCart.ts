"use client";

// State keranjang + resolver harga. Komponen kasir hanya menerima props;
// aturan harga/MOQ/stok tidak ditaruh di komponen presentasional.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  lineAmount,
  localPrice,
  lookupPrice,
  unitFactorOf,
  unitOptions,
  type ClientPrice,
} from "@/lib/pricing-client";
import { createId } from "@/lib/uuid";
import type { CustomerDto, ProductDto, SaleInput } from "@/types/api";

export interface CartLine {
  key: string;
  product: ProductDto;
  unitCode: string;
  qtyUnit: number;
  discount: number;
  factor: number;
  qtyBase: number;
  price: ClientPrice;
  amount: number;
  priceLoading: boolean;
}

export interface CartOptions {
  customer: CustomerDto | null;
  online: boolean;
}

export interface CartIssue {
  key: string;
  message: string;
}

function withPrice(line: CartLine, price: ClientPrice): CartLine {
  return {
    ...line,
    price,
    factor: unitFactorOf(line.product, line.unitCode),
    qtyBase: unitFactorOf(line.product, line.unitCode) * line.qtyUnit,
    amount: lineAmount({
      price,
      factor: unitFactorOf(line.product, line.unitCode),
      qtyBase: unitFactorOf(line.product, line.unitCode) * line.qtyUnit,
      discount: line.discount,
    }),
    priceLoading: false,
  };
}

export function useCart({ customer, online }: CartOptions) {
  const [lines, setLines] = useState<CartLine[]>([]);
  const [globalDiscount, setGlobalDiscount] = useState(0);
  const linesRef = useRef<CartLine[]>([]);
  const customerRef = useRef(customer);
  const onlineRef = useRef(online);

  useEffect(() => {
    linesRef.current = lines;
  }, [lines]);
  useEffect(() => {
    customerRef.current = customer;
  }, [customer]);
  useEffect(() => {
    onlineRef.current = online;
  }, [online]);

  const refreshPrice = useCallback(async (key: string) => {
    const line = linesRef.current.find((l) => l.key === key);
    if (!line) return;
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, priceLoading: true } : l)));
    const qtyBase = unitFactorOf(line.product, line.unitCode) * line.qtyUnit;
    const price = await lookupPrice({
      product: line.product,
      unitCode: line.unitCode,
      qtyBase,
      customer: customerRef.current,
      online: onlineRef.current,
    });
    setLines((prev) => prev.map((l) => (l.key === key ? withPrice(l, price) : l)));
  }, []);

  const addProduct = useCallback(
    (product: ProductDto, preferredUnitCode?: string): string => {
      const defaultOption = unitOptions(product).find((u) => u.isDefault) ?? unitOptions(product)[0];
      const unitCode = preferredUnitCode ?? defaultOption.code;
      const factor = unitFactorOf(product, unitCode);
      const qtyBase = factor;
      const existing = linesRef.current.find(
        (l) => l.product.id === product.id && l.unitCode === unitCode
      );
      const key = existing?.key ?? createId();
      if (existing) {
        setLines((prev) =>
          prev.map((l) =>
            l.key === key ? { ...l, qtyUnit: l.qtyUnit + 1, qtyBase: l.qtyBase + l.factor } : l
          )
        );
      } else {
        const price = localPrice({
          product,
          unitCode,
          qtyBase,
          customer: customerRef.current,
        });
        setLines((prev) => [
          ...prev,
          withPrice(
            {
              key,
              product,
              unitCode,
              qtyUnit: 1,
              discount: 0,
              factor,
              qtyBase,
              price,
              amount: 0,
              priceLoading: true,
            },
            price
          ),
        ]);
      }
      void refreshPrice(key);
      return key;
    },
    [refreshPrice]
  );

  const updateLine = useCallback(
    (key: string, patch: Partial<Pick<CartLine, "unitCode" | "qtyUnit" | "discount">>) => {
      const needPrice = patch.unitCode !== undefined || patch.qtyUnit !== undefined;
      setLines((prev) =>
        prev.map((line) => {
          if (line.key !== key) return line;
          const next: CartLine = { ...line, ...patch };
          if (patch.discount !== undefined) {
            next.amount = lineAmount({
              price: next.price,
              factor: next.factor,
              qtyBase: next.qtyBase,
              discount: next.discount,
            });
          }
          return next;
        })
      );
      if (needPrice) void refreshPrice(key);
    },
    [refreshPrice]
  );

  const removeLine = useCallback((key: string) => {
    setLines((prev) => prev.filter((l) => l.key !== key));
  }, []);

  const clear = useCallback(() => {
    setLines([]);
    setGlobalDiscount(0);
  }, []);

  // Harga khusus pelanggan berubah saat pelanggan diganti; saat kembali online
  // harga server juga harus diperbarui.
  useEffect(() => {
    const keys = linesRef.current.map((l) => l.key);
    if (keys.length > 0) keys.forEach((key) => void refreshPrice(key));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customer?.id, online, refreshPrice]);

  const subtotal = useMemo(
    () => lines.reduce((sum, l) => sum + l.amount, 0),
    [lines]
  );
  const gross = useMemo(
    () =>
      lines.reduce(
        (sum, l) => sum + lineAmount({ price: l.price, factor: l.factor, qtyBase: l.qtyBase, discount: 0 }),
        0
      ),
    [lines]
  );
  const lineDiscount = gross - subtotal;
  const total = Math.max(0, subtotal - globalDiscount);

  const issues = useMemo<CartIssue[]>(() => {
    const result: CartIssue[] = [];
    for (const line of lines) {
      if (line.qtyBase < line.product.moqBase) {
        result.push({
          key: `${line.key}-moq`,
          message: `${line.product.name}: minimal ${line.product.moqBase} ${line.product.baseUnit.code}`,
        });
      }
      if (line.qtyBase > line.product.stockBase) {
        result.push({
          key: `${line.key}-stock`,
          message: `${line.product.name}: stok tersedia ${line.product.stockBase} ${line.product.baseUnit.code}`,
        });
      }
      if (line.product.stockBase <= 0) {
        result.push({ key: `${line.key}-empty`, message: `${line.product.name}: stok habis` });
      }
    }
    return result;
  }, [lines]);

  return {
    lines,
    addProduct,
    updateLine,
    removeLine,
    clear,
    globalDiscount,
    setGlobalDiscount,
    subtotal,
    gross,
    lineDiscount,
    total,
    issues,
    priceLoading: lines.some((l) => l.priceLoading),
  };
}

export function cartToSaleItems(lines: CartLine[]): SaleInput["items"] {
  return lines.map((line) => ({
    productId: line.product.id,
    unitCode: line.unitCode,
    qtyUnit: line.qtyUnit,
    qtyBase: line.qtyBase,
    discount: line.discount,
  }));
}
