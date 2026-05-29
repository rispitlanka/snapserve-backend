import { Injectable, NotFoundException } from '@nestjs/common';
import { PrintTemplateType } from '../restaurants/dto/print-template-type.enum';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class AdminService {
  constructor(private readonly prisma: PrismaService) {}

  async saveGlobalTemplate(type: PrintTemplateType, htmlContent: string) {
    const data =
      type === PrintTemplateType.KOT
        ? { kotTemplate: htmlContent }
        : { billTemplate: htmlContent };
    const select =
      type === PrintTemplateType.KOT
        ? { id: true, kotTemplate: true }
        : { id: true, billTemplate: true };
    return this.prisma.systemConfig.upsert({
      where: { id: 'global' },
      create: { id: 'global', ...data },
      update: data,
      select,
    });
  }

  async getGlobalTemplate(type: PrintTemplateType) {
    const config = await this.prisma.systemConfig.findUnique({
      where: { id: 'global' },
      select: { kotTemplate: true, billTemplate: true },
    });
    const htmlContent =
      type === PrintTemplateType.KOT
        ? config?.kotTemplate
        : config?.billTemplate;
    if (!htmlContent) {
      throw new NotFoundException(`No global ${type} template has been set.`);
    }
    return { type, htmlContent };
  }
}
