import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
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
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import type { AuthUser } from '../common/types/auth-user.type';
import { CloudinaryService } from '../menu/cloudinary.service';
import { CreateRestaurantDto } from './dto/create-restaurant.dto';
import { parseCreateRestaurantFromDataField } from './restaurant-form.util';
import { UpdateLoyaltySettingsDto } from './dto/update-loyalty-settings.dto';
import { UpdateRestaurantDto } from './dto/update-restaurant.dto';
import { UpdateRestaurantProfileDto } from './dto/update-restaurant-profile.dto';
import { RestaurantsService } from './restaurants.service';

const RESTAURANT_LOGO_FIELD = 'logo';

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
      'Send multipart/form-data: field "data" (JSON string of CreateRestaurantDto: id, displayName, restaurantType, optional address/contact/legal fields, optional logoUrl) and optional field "logo" (image file). If "logo" is sent, it is uploaded to Cloudinary and overrides logoUrl in "data".',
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
            'JSON string: id (business ID), displayName, restaurantType, optional logoUrl, address, mobileNumber, email, website, legal fields, isActive.',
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
    const dto: CreateRestaurantDto = parseCreateRestaurantFromDataField(dataJson);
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

  @ApiOperation({ summary: 'Get loyalty settings (restaurant admin only)' })
  @Roles(Role.RESTAURANT_ADMIN)
  @Get('me/loyalty-settings')
  getLoyaltySettings(@CurrentUser() actor: AuthUser) {
    return this.restaurantsService.getLoyaltySettings(actor);
  }

  @ApiOperation({
    summary:
      'Update public profile for current restaurant (restaurant admin only). Cannot change business id, type, or legal fields.',
  })
  @Roles(Role.RESTAURANT_ADMIN)
  @Patch('me/profile')
  updateProfile(
    @CurrentUser() actor: AuthUser,
    @Body() dto: UpdateRestaurantProfileDto,
  ) {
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
    summary:
      'Update restaurant (super admin only). Can change any field including type and legal.',
  })
  @Roles(Role.SUPER_ADMIN)
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateRestaurantDto) {
    return this.restaurantsService.update(id, dto);
  }
}
