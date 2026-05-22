// ============================================================
// DIVERSIFICATION - Sector and theme constraints
// Ensures portfolio diversification across sectors and themes
// ============================================================

import type { Trade } from "@shared/schema";
import { storage } from "../storage";
import { resolveSectorForSymbol } from "../risk/portfolio-risk";

export interface SectorExposure {
  sector: string;
  weight: number;
  maxWeight: number;
  symbols: string[];
  count: number;
}

export interface ThemeExposure {
  theme: string;
  weight: number;
  maxWeight: number;
  symbols: string[];
  count: number;
}

export interface DiversificationConstraints {
  maxSectorWeight: number;
  maxThemeWeight: number;
  maxSinglePositionWeight: number;
  minPositions: number;
  maxPositions: number;
  allowedSectors: string[];
  blockedSectors: string[];
  allowedThemes: string[];
  blockedThemes: string[];
}

export interface DiversificationResult {
  allowed: boolean;
  reason: string | null;
  sectorExposure: SectorExposure[];
  themeExposure: ThemeExposure[];
  constraints: DiversificationConstraints;
  recommendations: string[];
}

const DEFAULT_CONSTRAINTS: DiversificationConstraints = {
  maxSectorWeight: 0.30,
  maxThemeWeight: 0.40,
  maxSinglePositionWeight: 0.15,
  minPositions: 3,
  maxPositions: 15,
  allowedSectors: [],
  blockedSectors: [],
  allowedThemes: [],
  blockedThemes: [],
};

const SECTOR_THEMES: Record<string, string[]> = {
  "Technology": ["Software", "Semiconductors", "Cloud", "AI", "Cybersecurity"],
  "Healthcare": ["Pharmaceuticals", "Biotechnology", "Medical Devices", "Health Insurance"],
  "Financials": ["Banks", "Insurance", "Asset Management", "Payments"],
  "Consumer": ["Retail", "E-commerce", "Consumer Goods", "Automotive"],
  "Energy": ["Oil & Gas", "Renewable Energy", "Utilities"],
  "Industrials": ["Manufacturing", "Aerospace", "Defense", "Construction"],
  "Real Estate": ["REITs", "Property Management"],
  "Materials": ["Mining", "Chemicals", "Metals"],
  "Communication": ["Telecom", "Media", "Entertainment"],
  "Utilities": ["Electric", "Gas", "Water"],
};

function round(value: number, digits = 4): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Get sector for a symbol
 */
function getSymbolSector(symbol: string): string {
  return resolveSectorForSymbol(symbol);
}

/**
 * Get theme for a symbol
 */
function getSymbolTheme(symbol: string): string {
  const sector = getSymbolSector(symbol);

  // Map sectors to themes
  for (const [theme, sectors] of Object.entries(SECTOR_THEMES)) {
    if (sectors.includes(sector)) {
      return theme;
    }
  }

  return sector; // Use sector as theme if no mapping found
}

/**
 * Calculate sector exposure
 */
async function calculateSectorExposure(
  userId: number,
  portfolioValue: number,
): Promise<SectorExposure[]> {
  const openTrades = await storage.getOpenTrades(userId);

  const sectorMap = new Map<string, { value: number; symbols: string[] }>();

  for (const trade of openTrades) {
    const sector = getSymbolSector(trade.symbol);
    const value = Math.abs(trade.quantity * trade.entryPrice);

    if (!sectorMap.has(sector)) {
      sectorMap.set(sector, { value: 0, symbols: [] });
    }

    const sectorData = sectorMap.get(sector)!;
    sectorData.value += value;
    sectorData.symbols.push(trade.symbol);
  }

  const exposures: SectorExposure[] = [];

  for (const [sector, data] of Array.from(sectorMap.entries())) {
    const weight = portfolioValue > 0 ? data.value / portfolioValue : 0;
    exposures.push({
      sector,
      weight: round(weight, 4),
      maxWeight: DEFAULT_CONSTRAINTS.maxSectorWeight,
      symbols: data.symbols,
      count: data.symbols.length,
    });
  }

  // Sort by weight descending
  exposures.sort((a, b) => b.weight - a.weight);

  return exposures;
}

/**
 * Calculate theme exposure
 */
async function calculateThemeExposure(
  userId: number,
  portfolioValue: number,
): Promise<ThemeExposure[]> {
  const openTrades = await storage.getOpenTrades(userId);

  const themeMap = new Map<string, { value: number; symbols: string[] }>();

  for (const trade of openTrades) {
    const theme = getSymbolTheme(trade.symbol);
    const value = Math.abs(trade.quantity * trade.entryPrice);

    if (!themeMap.has(theme)) {
      themeMap.set(theme, { value: 0, symbols: [] });
    }

    const themeData = themeMap.get(theme)!;
    themeData.value += value;
    themeData.symbols.push(trade.symbol);
  }

  const exposures: ThemeExposure[] = [];

  for (const [theme, data] of Array.from(themeMap.entries())) {
    const weight = portfolioValue > 0 ? data.value / portfolioValue : 0;
    exposures.push({
      theme,
      weight: round(weight, 4),
      maxWeight: DEFAULT_CONSTRAINTS.maxThemeWeight,
      symbols: data.symbols,
      count: data.symbols.length,
    });
  }

  // Sort by weight descending
  exposures.sort((a, b) => b.weight - a.weight);

  return exposures;
}

/**
 * Check diversification constraints
 */
export async function checkDiversification(
  userId: number,
  symbol: string,
  positionValue: number,
  portfolioValue: number,
  constraints: Partial<DiversificationConstraints> = {},
): Promise<DiversificationResult> {
  const mergedConstraints = { ...DEFAULT_CONSTRAINTS, ...constraints };

  // Get current sector and theme exposure
  const sectorExposure = await calculateSectorExposure(userId, portfolioValue);
  const themeExposure = await calculateThemeExposure(userId, portfolioValue);

  // Get sector and theme for new position
  const newSector = getSymbolSector(symbol);
  const newTheme = getSymbolTheme(symbol);

  // Calculate new exposure if position is added
  const newSectorWeight = sectorExposure.find((s) => s.sector === newSector)?.weight ?? 0;
  const newSectorWeightWithPosition = newSectorWeight + (positionValue / portfolioValue);

  const newThemeWeight = themeExposure.find((t) => t.theme === newTheme)?.weight ?? 0;
  const newThemeWeightWithPosition = newThemeWeight + (positionValue / portfolioValue);

  const reasons: string[] = [];
  const recommendations: string[] = [];

  // Check sector constraints
  if (newSectorWeightWithPosition > mergedConstraints.maxSectorWeight) {
    reasons.push(
      `Sector ${newSector} would exceed max weight of ${round(mergedConstraints.maxSectorWeight * 100, 1)}% (current: ${round(newSectorWeight * 100, 1)}%, new: ${round(newSectorWeightWithPosition * 100, 1)}%)`,
    );
    recommendations.push(`Consider reducing position size or adding positions from other sectors`);
  }

  // Check theme constraints
  if (newThemeWeightWithPosition > mergedConstraints.maxThemeWeight) {
    reasons.push(
      `Theme ${newTheme} would exceed max weight of ${round(mergedConstraints.maxThemeWeight * 100, 1)}% (current: ${round(newThemeWeight * 100, 1)}%, new: ${round(newThemeWeightWithPosition * 100, 1)}%)`,
    );
    recommendations.push(`Consider reducing position size or adding positions from other themes`);
  }

  // Check blocked sectors
  if (mergedConstraints.blockedSectors.includes(newSector)) {
    reasons.push(`Sector ${newSector} is blocked`);
    recommendations.push(`Consider positions from allowed sectors only`);
  }

  // Check blocked themes
  if (mergedConstraints.blockedThemes.includes(newTheme)) {
    reasons.push(`Theme ${newTheme} is blocked`);
    recommendations.push(`Consider positions from allowed themes only`);
  }

  // Check position count
  const openTrades = await storage.getOpenTrades(userId);
  if (openTrades.length >= mergedConstraints.maxPositions) {
    reasons.push(`Maximum position count (${mergedConstraints.maxPositions}) reached`);
    recommendations.push(`Close existing positions before adding new ones`);
  }

  // Check single position weight
  const positionWeight = positionValue / portfolioValue;
  if (positionWeight > mergedConstraints.maxSinglePositionWeight) {
    reasons.push(
      `Position would exceed max single position weight of ${round(mergedConstraints.maxSinglePositionWeight * 100, 1)}% (current: ${round(positionWeight * 100, 1)}%)`,
    );
    recommendations.push(`Reduce position size to stay within single position limit`);
  }

  const allowed = reasons.length === 0;

  // Generate recommendations if not allowed
  if (!allowed) {
    // Add general diversification recommendations
    const topSectors = sectorExposure.slice(0, 3);
    if (topSectors.length > 0) {
      const topSectorNames = topSectors.map((s) => s.sector).join(", ");
      recommendations.push(`Current top sectors: ${topSectorNames}`);
    }

    const underrepresentedSectors = sectorExposure.filter((s) => s.weight < 0.10);
    if (underrepresentedSectors.length > 0) {
      const underrepresentedNames = underrepresentedSectors.map((s) => s.sector).join(", ");
      recommendations.push(`Consider adding positions from: ${underrepresentedNames}`);
    }
  }

  return {
    allowed,
    reason: allowed ? null : reasons.join("; "),
    sectorExposure,
    themeExposure,
    constraints: mergedConstraints,
    recommendations,
  };
}

/**
 * Get diversification recommendations
 */
export async function getDiversificationRecommendations(
  userId: number,
  portfolioValue: number,
): Promise<{
  sectorExposure: SectorExposure[];
  themeExposure: ThemeExposure[];
  recommendations: string[];
  riskScore: number;
}> {
  const sectorExposure = await calculateSectorExposure(userId, portfolioValue);
  const themeExposure = await calculateThemeExposure(userId, portfolioValue);

  const recommendations: string[] = [];

  // Check for concentration risk
  const maxSectorWeight = Math.max(...sectorExposure.map((s) => s.weight), 0);
  if (maxSectorWeight > DEFAULT_CONSTRAINTS.maxSectorWeight) {
    const concentratedSector = sectorExposure.find((s) => s.weight === maxSectorWeight);
    recommendations.push(
      `Reduce exposure to ${concentratedSector?.sector} sector (currently ${round(maxSectorWeight * 100, 1)}%)`,
    );
  }

  const maxThemeWeight = Math.max(...themeExposure.map((t) => t.weight), 0);
  if (maxThemeWeight > DEFAULT_CONSTRAINTS.maxThemeWeight) {
    const concentratedTheme = themeExposure.find((t) => t.weight === maxThemeWeight);
    recommendations.push(
      `Reduce exposure to ${concentratedTheme?.theme} theme (currently ${round(maxThemeWeight * 100, 1)}%)`,
    );
  }

  // Check for under-diversification
  const openTrades = await storage.getOpenTrades(userId);
  if (openTrades.length < DEFAULT_CONSTRAINTS.minPositions) {
    recommendations.push(
      `Consider adding more positions to reach minimum of ${DEFAULT_CONSTRAINTS.minPositions} positions`,
    );
  }

  // Calculate risk score (0 = well diversified, 1 = concentrated)
  const sectorConcentration = maxSectorWeight / DEFAULT_CONSTRAINTS.maxSectorWeight;
  const themeConcentration = maxThemeWeight / DEFAULT_CONSTRAINTS.maxThemeWeight;
  const positionCountScore = Math.max(0, 1 - openTrades.length / DEFAULT_CONSTRAINTS.maxPositions);
  const riskScore = round((sectorConcentration + themeConcentration + positionCountScore) / 3, 4);

  return {
    sectorExposure,
    themeExposure,
    recommendations,
    riskScore,
  };
}

/**
 * Get allowed sectors for a symbol
 */
export function getAllowedSectorsForSymbol(
  symbol: string,
  constraints: Partial<DiversificationConstraints> = {},
): string[] {
  const mergedConstraints = { ...DEFAULT_CONSTRAINTS, ...constraints };
  const sector = getSymbolSector(symbol);
  const theme = getSymbolTheme(symbol);

  const allowedSectors: string[] = [];

  if (mergedConstraints.allowedSectors.length > 0) {
    if (mergedConstraints.allowedSectors.includes(sector)) {
      allowedSectors.push(sector);
    }
  } else {
    allowedSectors.push(sector);
  }

  if (mergedConstraints.allowedThemes.length > 0) {
    if (mergedConstraints.allowedThemes.includes(theme)) {
      allowedSectors.push(theme);
    }
  }

  return Array.from(new Set(allowedSectors));
}

/**
 * Update diversification constraints
 */
export function updateDiversificationConstraints(
  updates: Partial<DiversificationConstraints>,
): DiversificationConstraints {
  return { ...DEFAULT_CONSTRAINTS, ...updates };
}
