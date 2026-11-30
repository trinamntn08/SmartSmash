import { fitHomography, type Matrix3, type Point, type Quad } from '../../geometry/projective';

export const doublesCourt = { widthM: 6.1, lengthM: 13.4 } as const;
export const courtMidpointY = doublesCourt.lengthM / 2;
export const courtCornerLabels = ['Near left', 'Near right', 'Far right', 'Far left'] as const;

export function calibrateCourt(corners: Quad<Point>): Matrix3 | null {
  return fitHomography(corners, [
    { x: 0, y: 0 }, { x: doublesCourt.widthM, y: 0 },
    { x: doublesCourt.widthM, y: doublesCourt.lengthM }, { x: 0, y: doublesCourt.lengthM },
  ]);
}
