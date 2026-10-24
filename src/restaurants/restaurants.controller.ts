import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { PrintTemplateType } from './dto/print-template-type.enum';
import { UpsertPrintSettingsDto } from './dto/upsert-print-settings.dto';
import { PrintSettingType } from '@prisma/client';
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
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import type { AuthUser } from '../common/types/auth-user.type';
import { CloudinaryService } from '../menu/cloudinary.service';
import { CreateRestaurantDto } from './dto/create-restaurant.dto';
import {
  hasUpdateRestaurantPayload,
  hasUpdateRestaurantProfilePayload,
  parseCreateRestaurantFromDataField,
  parseUpdateRestaurantFromBody,
  parseUpdateRestaurantProfileFromBody,
} from './restaurant-form.util';
import { UpdateLoyaltySettingsDto } from './dto/update-loyalty-settings.dto';
import { UpdatePosSettingsDto } from './dto/update-pos-settings.dto';
import { UpdateRestaurantDto } from './dto/update-restaurant.dto';
import { UpdateRestaurantProfileDto } from './dto/update-restaurant-profile.dto';
import { UpdateDeliverySettingsDto } from './dto/update-delivery-settings.dto';
import {
  CreateDeliveryZoneDto,
  UpdateDeliveryZoneDto,
} from './dto/create-delivery-zone.dto';
import { RestaurantsService } from './restaurants.service';

const RESTAURANT_LOGO_FIELD = 'logo';
const PRINT_TEMPLATE_FIELD = 'template';

const MAX_TEMPLATE_SIZE = 100 * 1024; // 100 KB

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

const restaurantLogoMulterOptions = {
  storage: memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (
    _req: Express.Request,
    file: Express.Multer.File,
    cb: FileFilterCallback,
  ) => {
    if (!file.mimetype.startsWith('image/')) {
      cb(
        new BadRequestException(
          `Upload rejected: "${file.originalname}" is not an image (received MIME type ${file.mimetype}).`,
        ),
      );
      return;
    }
    cb(null, true);
  },
};

@ApiTags('Restaurants')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('restaurants')
export class RestaurantsController {
  constructor(
    private readonly restaurantsService: RestaurantsService,
    private readonly cloudinaryService: CloudinaryService,
  ) {}

  @ApiOperation({
    summary: 'Create restaurant (super admin only)',
    description:
      'Send multipart/form-data: field "data" (JSON string of CreateRestaurantDto: id, displayName, restaurantType, optional address/contact/legal fields, optional logoUrl, optional brandColor, optional imagePreviewOnPosScreen) and optional field "logo" (image file). If "logo" is sent, it is uploaded to Cloudinary and overrides logoUrl in "data".',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['data'],
      properties: {
        data: {
          type: 'string',
          description:
            'JSON string: id (business ID), displayName, restaurantType, optional logoUrl, address, mobileNumber, email, website, legal fields, isActive, brandColor, imagePreviewOnPosScreen.',
        },
        logo: {
          type: 'string',
          format: 'binary',
          description: 'Optional logo image file (PNG, JPEG, WebP, etc.)',
        },
      },
    },
  })
  @Roles(Role.SUPER_ADMIN)
  @UseInterceptors(
    FileInterceptor(RESTAURANT_LOGO_FIELD, restaurantLogoMulterOptions),
  )
  @Post()
  async create(
    @Body('data') dataJson: string,
    @UploadedFile() logo?: Express.Multer.File,
  ) {
    const dto: CreateRestaurantDto =
      parseCreateRestaurantFromDataField(dataJson);
    if (logo) {
      dto.logoUrl = await this.cloudinaryService.uploadRestaurantLogo(logo);
    }
    return this.restaurantsService.create(dto);
  }

  @ApiOperation({ summary: 'List restaurants (super admin only)' })
  @Roles(Role.SUPER_ADMIN)
  @Get()
  list() {
    return this.restaurantsService.list();
  }

  @ApiOperation({
    summary: 'Get current restaurant details (restaurant admin and cashier)',
  })
  @Roles(Role.RESTAURANT_ADMIN, Role.CASHIER, Role.WAITER)
  @Get('me')
  getMe(@CurrentUser() actor: AuthUser) {
    return this.restaurantsService.getMe(actor);
  }

  @ApiOperation({ summary: 'Get loyalty settings (restaurant admin only)' })
  @Roles(Role.RESTAURANT_ADMIN)
  @Get('me/loyalty-settings')
  getLoyaltySettings(@CurrentUser() actor: AuthUser) {
    return this.restaurantsService.getLoyaltySettings(actor);
  }

  @ApiOperation({
    summary:
      'Update public profile for current restaurant (restaurant admin only). Cannot change business id, type, or legal fields.',
    description:
      'JSON body or multipart/form-data with field "data" (JSON of public profile fields) and optional field "logo" (image). Extra fields from GET /restaurants/me are ignored. If "logo" is sent, it is uploaded to Cloudinary and overrides logoUrl.',
  })
  @ApiConsumes('application/json', 'multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        displayName: { type: 'string' },
        logoUrl: { type: 'string' },
        data: {
          type: 'string',
          description:
            'Optional JSON string of profile fields when using multipart.',
        },
        logo: {
          type: 'string',
          format: 'binary',
          description: 'Optional logo image file (PNG, JPEG, WebP, etc.)',
        },
      },
    },
  })
  @Roles(Role.RESTAURANT_ADMIN)
  @UseInterceptors(
    FileInterceptor(RESTAURANT_LOGO_FIELD, restaurantLogoMulterOptions),
  )
  @Patch('me/profile')
  async updateProfile(
    @CurrentUser() actor: AuthUser,
    @Body() body: Record<string, unknown>,
    @UploadedFile() logo?: Express.Multer.File,
  ) {
    const dto: UpdateRestaurantProfileDto =
      parseUpdateRestaurantProfileFromBody(body ?? {});
    if (logo) {
      dto.logoUrl = await this.cloudinaryService.uploadRestaurantLogo(logo);
    }
    if (!hasUpdateRestaurantProfilePayload(dto)) {
      throw new BadRequestException(
        'Send at least one profile field or a logo file.',
      );
    }
    return this.restaurantsService.updateProfile(actor, dto);
  }

  @ApiOperation({ summary: 'Update loyalty settings (restaurant admin only)' })
  @Roles(Role.RESTAURANT_ADMIN)
  @Patch('me/loyalty-settings')
  updateLoyaltySettings(
    @CurrentUser() actor: AuthUser,
    @Body() dto: UpdateLoyaltySettingsDto,
  ) {
    return this.restaurantsService.updateLoyaltySettings(actor, dto);
  }

  @ApiOperation({
    summary: 'Get delivery settings and zones (restaurant admin only)',
    description:
      'Returns whether delivery is enabled, the restaurant map pin, and all named delivery zones with prices and polygon points. Zones may nest; the innermost matching zone is used at checkout.',
  })
  @Roles(Role.RESTAURANT_ADMIN)
  @Get('me/delivery-settings')
  getDeliverySettings(@CurrentUser() actor: AuthUser) {
    return this.restaurantsService.getDeliverySettings(actor);
  }

  @ApiOperation({
    summary: 'Update delivery settings (restaurant admin only)',
    description:
      'Turn delivery on or off and set the restaurant pin (deliveryLat, deliveryLng) on the Sri Lanka map. The pin is required to enable delivery and is used to center the map when drawing zones. Existing zones are kept.',
  })
  @ApiBody({ type: UpdateDeliverySettingsDto })
  @Roles(Role.RESTAURANT_ADMIN)
  @Patch('me/delivery-settings')
  updateDeliverySettings(
    @CurrentUser() actor: AuthUser,
    @Body() dto: UpdateDeliverySettingsDto,
  ) {
    return this.restaurantsService.updateDeliverySettings(actor, dto);
  }

  @ApiOperation({
    summary:
      'Get POS settings (default bill print type) for current restaurant (restaurant admin, cashier, waiter)',
  })
  @Roles(Role.RESTAURANT_ADMIN, Role.CASHIER, Role.WAITER)
  @Get(['me/pos-settings', '/pos/settings'])
  getPosSettings(@CurrentUser() actor: AuthUser) {
    return this.restaurantsService.getPosSettings(actor);
  }

  @ApiOperation({
    summary:
      'Update POS settings (default bill print type) for current restaurant (restaurant admin only)',
  })
  @Roles(Role.RESTAURANT_ADMIN)
  @Patch(['me/pos-settings', '/pos/settings'])
  updatePosSettings(
    @CurrentUser() actor: AuthUser,
    @Body() dto: UpdatePosSettingsDto,
  ) {
    return this.restaurantsService.updatePosSettings(actor, dto);
  }

  @ApiOperation({
    summary: 'Create a delivery zone (restaurant admin only)',
    description:
      'Draw a closed zone on the Sri Lanka map (any number of corners). The last point must be the starting point (A → B → … → A). Name the zone and set the delivery fee. Nested zones are allowed.',
  })
  @ApiBody({ type: CreateDeliveryZoneDto })
  @Roles(Role.RESTAURANT_ADMIN)
  @Post('me/delivery-zones')
  createDeliveryZone(
    @CurrentUser() actor: AuthUser,
    @Body() dto: CreateDeliveryZoneDto,
  ) {
    return this.restaurantsService.createDeliveryZone(actor, dto);
  }

  @ApiOperation({
    summary: 'Update a delivery zone (restaurant admin only)',
    description:
      'Change the zone name, delivery fee, and/or polygon points. New points must form a closed ring that ends at the starting point.',
  })
  @ApiBody({ type: UpdateDeliveryZoneDto })
  @Roles(Role.RESTAURANT_ADMIN)
  @Patch('me/delivery-zones/:id')
  updateDeliveryZone(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateDeliveryZoneDto,
  ) {
    return this.restaurantsService.updateDeliveryZone(actor, id, dto);
  }

  @ApiOperation({
    summary: 'Delete a delivery zone (restaurant admin only)',
    description:
      'Removes the zone. Existing public orders keep their stored delivery amount; the zone link is cleared.',
  })
  @Roles(Role.RESTAURANT_ADMIN)
  @Delete('me/delivery-zones/:id')
  deleteDeliveryZone(@CurrentUser() actor: AuthUser, @Param('id') id: string) {
    return this.restaurantsService.deleteDeliveryZone(actor, id);
  }

  @ApiOperation({
    summary:
      'Get print settings for the current restaurant by type (restaurant admin and cashier)',
  })
  @Roles(Role.RESTAURANT_ADMIN, Role.CASHIER, Role.WAITER)
  @Get('me/print-settings/:type')
  getPrintSettings(
    @CurrentUser() actor: AuthUser,
    @Param('type') typeRaw: string,
  ) {
    const type = typeRaw?.toUpperCase() as PrintSettingType;
    if (!Object.values(PrintSettingType).includes(type)) {
      throw new BadRequestException(
        `Invalid type "${typeRaw}". Must be KOT or BILL.`,
      );
    }
    return this.restaurantsService.getPrintSettings(actor, type);
  }

  @ApiOperation({
    summary:
      'Save print settings for the current restaurant by type (restaurant admin only)',
  })
  @Roles(Role.RESTAURANT_ADMIN)
  @Put('me/print-settings/:type')
  upsertPrintSettings(
    @CurrentUser() actor: AuthUser,
    @Param('type') typeRaw: string,
    @Body() dto: UpsertPrintSettingsDto,
  ) {
    const type = typeRaw?.toUpperCase() as PrintSettingType;
    if (!Object.values(PrintSettingType).includes(type)) {
      throw new BadRequestException(
        `Invalid type "${typeRaw}". Must be KOT or BILL.`,
      );
    }
    return this.restaurantsService.upsertPrintSettings(actor, type, dto);
  }

  @ApiOperation({
    summary:
      'Update restaurant (super admin only). Can change any field including type and legal.',
    description:
      'JSON body or multipart/form-data with field "data" (JSON of UpdateRestaurantDto) and optional field "logo" (image). If "logo" is sent, it is uploaded to Cloudinary and overrides logoUrl.',
  })
  @ApiConsumes('application/json', 'multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        displayName: { type: 'string' },
        logoUrl: { type: 'string' },
        data: {
          type: 'string',
          description:
            'Optional JSON string of restaurant fields when using multipart.',
        },
        logo: {
          type: 'string',
          format: 'binary',
          description: 'Optional logo image file (PNG, JPEG, WebP, etc.)',
        },
      },
    },
  })
  @Roles(Role.SUPER_ADMIN)
  @UseInterceptors(
    FileInterceptor(RESTAURANT_LOGO_FIELD, restaurantLogoMulterOptions),
  )
  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
    @UploadedFile() logo?: Express.Multer.File,
  ) {
    const dto: UpdateRestaurantDto = parseUpdateRestaurantFromBody(body ?? {});
    if (logo) {
      dto.logoUrl = await this.cloudinaryService.uploadRestaurantLogo(logo);
    }
    if (!hasUpdateRestaurantPayload(dto)) {
      throw new BadRequestException(
        'Send at least one restaurant field or a logo file.',
      );
    }
    return this.restaurantsService.update(id, dto);
  }

  @ApiOperation({
    summary: 'Save KOT or Bill print template (restaurant admin only)',
    description:
      'Send multipart/form-data: field "type" (KOT | BILL) and field "template" (HTML file, max 100 KB). Replaces any previously saved template for that type.',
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
  @Roles(Role.RESTAURANT_ADMIN)
  @UseInterceptors(
    FileInterceptor(PRINT_TEMPLATE_FIELD, printTemplateMulterOptions),
  )
  @Post('me/templates')
  async saveTemplate(
    @CurrentUser() actor: AuthUser,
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
    return this.restaurantsService.saveTemplate(actor, type, htmlContent);
  }

  @ApiOperation({
    summary: 'Get KOT or Bill print template (restaurant admin and cashier)',
    description: 'Returns the saved HTML template for the given type.',
  })
  @Roles(Role.RESTAURANT_ADMIN, Role.CASHIER, Role.WAITER)
  @Get('me/templates/:type')
  getTemplate(@CurrentUser() actor: AuthUser, @Param('type') typeRaw: string) {
    const type = typeRaw?.toUpperCase() as PrintTemplateType;
    if (!Object.values(PrintTemplateType).includes(type)) {
      throw new BadRequestException(
        `Invalid template type "${typeRaw}". Must be KOT or BILL.`,
      );
    }
    return this.restaurantsService.getTemplate(actor, type);
  }
}
