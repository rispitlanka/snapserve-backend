import {
  registerDecorator,
  ValidationArguments,
  ValidationOptions,
} from 'class-validator';

export function MaxDecimalPlaces(
  maxPlaces: number,
  validationOptions?: ValidationOptions,
) {
  return (object: object, propertyName: string) => {
    registerDecorator({
      name: 'maxDecimalPlaces',
      target: object.constructor,
      propertyName,
      constraints: [maxPlaces],
      options: validationOptions,
      validator: {
        validate(value: unknown, args: ValidationArguments) {
          if (typeof value !== 'number' || Number.isNaN(value)) {
            return false;
          }
          const places = args.constraints[0] as number;
          const factor = 10 ** places;
          return Math.abs(Math.round(value * factor) - value * factor) < 1e-8;
        },
        defaultMessage(args: ValidationArguments) {
          const places = args.constraints[0] as number;
          return `${args.property} must have at most ${places} decimal places`;
        },
      },
    });
  };
}
