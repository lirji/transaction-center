package com.lrj.trade.server;

import com.lrj.trade.payment.PaymentNotificationService;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.util.Collections;
import java.util.TreeMap;
import java.util.List;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

/** 独立渠道通知入口，仅开放支付通知；未安装验签器时默认拒绝。 */
@RestController
@RequestMapping("/callbacks/v1")
public class PaymentNotificationController {
    private static final int MAX_BODY=65536;
    private final PaymentNotificationService notifications;

    /** 仅注入可信接收链路。 */
    public PaymentNotificationController(PaymentNotificationService notifications) { this.notifications=notifications; }

    /** 不经表单或JSON重编码，流式上限同时覆盖分块传输。 */
    @PostMapping("/{provider}/{bindingRef}/payment")
    public ResponseEntity<String> payment(@PathVariable String provider,@PathVariable String bindingRef,
            HttpServletRequest request) throws IOException {
        if(!provider.matches("[A-Za-z0-9_-]{1,64}") || !bindingRef.matches("[A-Za-z0-9_-]{16,64}"))
            return ResponseEntity.status(403).build();
        if(request.getContentLengthLong()>MAX_BODY) return ResponseEntity.status(413).build();
        byte[] raw=request.getInputStream().readNBytes(MAX_BODY+1);
        if(raw.length>MAX_BODY) return ResponseEntity.status(413).build();
        var headers=new TreeMap<String,List<String>>(String.CASE_INSENSITIVE_ORDER);
        for(String name:Collections.list(request.getHeaderNames()))
            headers.put(name,List.copyOf(Collections.list(request.getHeaders(name))));
        if(!notifications.accept(provider,bindingRef,Collections.unmodifiableMap(headers),raw))
            return ResponseEntity.status(403).build();
        // 仅在收件箱及任务已经提交后按渠道协议确认，其他渠道保留历史 204。
        if(com.lrj.trade.payment.PaymentProductGate.ALIPAY_QR.equals(provider))
            return ResponseEntity.ok().contentType(org.springframework.http.MediaType.TEXT_PLAIN).body("success");
        return ResponseEntity.noContent().build();
    }
}
