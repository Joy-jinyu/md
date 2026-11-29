/** 设置里的「图床」一类（只在网页里有）：连着本机网关时是 ImageHostSection，没连时说要网关、给去「本机网关」的按钮。布局见 DESIGN.md「屏幕：设置」。 */
import { t } from "../../i18n";
import { storageKind } from "../../store/backend";
import { Button } from "../../ui/button";
import { ImageHostSection } from "./ImageHostSection";
import { Group, Row } from "./parts";

export function ImageHostPanel(props: { onGoGateway: () => void }) {
  return (
    <If
      when={storageKind().kind === "gateway"}
      else={
        <Group testID="image-host-needs-gateway">
          <Row
            label={t("图床要连着本机网关才能用", "Image hosting needs the local gateway")}
            description={t("图片经本机网关传到图床，上传接口的密钥也存在网关里。", "Images are uploaded through the local gateway, which also keeps the host’s credentials.")}
            control={<Button testID="image-host-go-gateway" variant="outline" label={t("设置本机网关", "Set up local gateway")} onPress={props.onGoGateway} />}
          />
        </Group>
      }
    >
      <ImageHostSection />
    </If>
  );
}
