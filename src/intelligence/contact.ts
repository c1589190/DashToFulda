import type { GeoPoint } from "../model/types.js";
import { digestOf } from "../storage/digest.js";

export const GROUND_CONTACT_THRESHOLD_KM = 30;

export interface CorridorCarrier {
  location: GeoPoint;
  corridor?: string;
  theater?: string;
}

export type GroundContactActor = GeoPoint | CorridorCarrier;

export interface GroundContactOptions {
  thresholdKm?: number;
  distanceKm?: number;
  sameCorridor?: boolean;
}

export interface GroundContactAssessment {
  contact: boolean;
  distanceKm: number;
  thresholdKm: number;
  conditions: {
    withinDistance: boolean;
    sameCorridor: boolean;
  };
  grantsIdentification: false;
  identificationLevel: null;
}

function toRad(degree: number): number {
  return (degree * Math.PI) / 180;
}

export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function actorLocation(actor: GroundContactActor): GeoPoint {
  return "location" in actor ? actor.location : actor;
}

export function assessGroundContact(
  left: GroundContactActor,
  right: GroundContactActor,
  options: GroundContactOptions = {},
): GroundContactAssessment {
  const thresholdKm = options.thresholdKm ?? GROUND_CONTACT_THRESHOLD_KM;
  const distanceKm =
    options.distanceKm ?? haversineKm(actorLocation(left), actorLocation(right));
  const leftMeta = left as { corridor?: string; theater?: string };
  const rightMeta = right as { corridor?: string; theater?: string };
  const inferredSame = !!leftMeta.corridor && leftMeta.corridor === rightMeta.corridor;
  const sameCorridor = options.sameCorridor ?? inferredSame;
  const withinDistance = distanceKm < thresholdKm - 1e-6;
  return {
    contact: withinDistance || sameCorridor,
    distanceKm,
    thresholdKm,
    conditions: {
      withinDistance,
      sameCorridor,
    },
    grantsIdentification: false,
    identificationLevel: null,
  };
}

/** 仅用于稳定展示/测试的接触摘要，不授予识别。 */
export function contactDigest(assessment: GroundContactAssessment): string {
  return digestOf({
    contact: assessment.contact,
    distanceKm: Math.round(assessment.distanceKm * 1000) / 1000,
    thresholdKm: assessment.thresholdKm,
    conditions: assessment.conditions,
    grantsIdentification: false,
  });
}
