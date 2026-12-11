import { z } from "zod";

// Car bodies are fixed in code, smallest first. The order is what "larger" means when a trip is given a bigger vehicle
// than it was booked for (an upgrade); a smaller one is never allowed.
export const carBodies = ["SEDAN", "SUV", "MINIVAN", "VAN"] as const;
export const CarBody = z.enum(carBodies).meta({ id: "CarBody" });
export type CarBody = z.infer<typeof CarBody>;

// Whether a vehicle with this body can serve a trip booked for that one: the same size or larger.
export const canServe = (vehicle: CarBody, booked: CarBody) =>
  carBodies.indexOf(vehicle) >= carBodies.indexOf(booked);

export interface CarCapacity {
  passengers: number;
  largeLuggage: number;
  mediumLuggage: number;
  smallLuggage: number;
}

// What fits in each body. The database holds the same limits (the Trip_fits_car check, trips migration); a server test
// keeps the two in step.
// PLACEHOLDER numbers: the client hasn't given the real ones yet. Change both places together.
export const carCapacity: Record<CarBody, CarCapacity> = {
  SEDAN: { passengers: 4, largeLuggage: 2, mediumLuggage: 1, smallLuggage: 2 },
  SUV: { passengers: 6, largeLuggage: 3, mediumLuggage: 2, smallLuggage: 3 },
  MINIVAN: { passengers: 7, largeLuggage: 4, mediumLuggage: 3, smallLuggage: 4 },
  VAN: { passengers: 14, largeLuggage: 8, mediumLuggage: 6, smallLuggage: 8 },
};

// Whether a load fits a car body. A bag can go in any space at least its size: a medium bag in a large bag's space, a
// small one in either. Each seat nobody sits in takes one medium or small bag (not a large one). So the large bags need
// large spaces, the large and medium ones together need large, medium or free-seat spaces, and every bag needs a space.
// The database's Trip_fits_car check holds the same rule.
export const fitsCar = (car: CarBody, load: CarCapacity) => {
  const capacity = carCapacity[car];
  if (
    load.passengers < 1 ||
    load.passengers > capacity.passengers ||
    load.largeLuggage < 0 ||
    load.mediumLuggage < 0 ||
    load.smallLuggage < 0
  ) {
    return false;
  }
  const freeSeats = capacity.passengers - load.passengers;
  return (
    load.largeLuggage <= capacity.largeLuggage &&
    load.largeLuggage + load.mediumLuggage <=
      capacity.largeLuggage + capacity.mediumLuggage + freeSeats &&
    load.largeLuggage + load.mediumLuggage + load.smallLuggage <=
      capacity.largeLuggage + capacity.mediumLuggage + capacity.smallLuggage + freeSeats
  );
};
