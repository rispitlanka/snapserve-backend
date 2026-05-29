import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Role } from '@prisma/client';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { memoryStorage } from 'multer';
import type { FileFilterCallback } from 'multer';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { PrintTemplateType } from '../restaurants/dto/print-template-type.enum';
import { AdminService } from './admin.service';

const PRINT_TEMPLATE_FIELD = 'template';
const MAX_TEMPLATE_SIZE = 100 * 1024;

const HTML_BASIC_OPEN_RE = /<html[\s>]/i;
const HTML_BASIC_CLOSE_RE = /<\/html>/i;

function validateHtmlContent(content: string, filename: string): void {
  if (!HTML_BASIC_OPEN_RE.test(content) || !HTML_BASIC_CLOSE_RE.test(content)) {
    throw new BadRequestException(
      `"${filename}" does not appear to be a valid HTML document. It must contain <html> and </html> tags.`,
    );
  }
}

const printTemplateMulterOptions = {
  storage: memoryStorage(),
  limits: { fileSize: MAX_TEMPLATE_SIZE },
  fileFilter: (
    _req: Express.Request,
    file: Express.Multer.File,
    cb: FileFilterCallback,
  ) => {
    const isHtmlMime =
      file.mimetype === 'text/html' ||
      file.mimetype === 'application/octet-stream';
    const isHtmlExt = file.originalname.toLowerCase().endsWith('.html');
    if (!isHtmlMime && !isHtmlExt) {
      cb(
        new BadRequestException(
          `Upload rejected: "${file.originalname}" must be an HTML file.`,
        ),
      );
      return;
    }
    cb(null, true);
  },
};

@ApiTags('Admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.SUPER_ADMIN)
@Controller('admin')
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @ApiOperation({
    summary: 'Save global KOT or Bill print template (super admin only)',
    description:
      'Send multipart/form-data: field "type" (KOT | BILL) and field "template" (HTML file, max 100 KB). Replaces the current global template for that type. Restaurants that have not set their own template will fall back to this.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['type', 'template'],
      properties: {
        type: {
          type: 'string',
          enum: ['KOT', 'BILL'],
          description: 'Template type',
        },
        template: {
          type: 'string',
          format: 'binary',
          description: 'HTML file (max 100 KB)',
        },
      },
    },
  })
  @UseInterceptors(
    FileInterceptor(PRINT_TEMPLATE_FIELD, printTemplateMulterOptions),
  )
  @Post('templates')
  async saveGlobalTemplate(
    @Body('type') typeRaw: string,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) {
      throw new BadRequestException('An HTML template file is required.');
    }
    const type = typeRaw?.toUpperCase() as PrintTemplateType;
    if (!Object.values(PrintTemplateType).includes(type)) {
      throw new BadRequestException(
        `Invalid template type "${typeRaw}". Must be KOT or BILL.`,
      );
    }
    const htmlContent = file.buffer.toString('utf-8');
    validateHtmlContent(htmlContent, file.originalname);
    return this.adminService.saveGlobalTemplate(type, htmlContent);
  }

  @ApiOperation({
    summary: 'Get global KOT or Bill print template (super admin only)',
    description: 'Returns the current global HTML template for the given type.',
  })
  @Get('templates/:type')
  getGlobalTemplate(@Param('type') typeRaw: string) {
    const type = typeRaw?.toUpperCase() as PrintTemplateType;
    if (!Object.values(PrintTemplateType).includes(type)) {
      throw new BadRequestException(
        `Invalid template type "${typeRaw}". Must be KOT or BILL.`,
      );
    }
    return this.adminService.getGlobalTemplate(type);
  }
}
