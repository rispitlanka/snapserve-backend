import { PartialType } from '@nestjs/swagger';
import { CreateEmployeeDto } from './create-employee.dto';

/**
 * Any profile field can change. Status and leave date are not here: they
 * change only through POST /employees/:id/resign and /reinstate.
 */
export class UpdateEmployeeDto extends PartialType(CreateEmployeeDto) {}
