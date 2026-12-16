// swift bin/qr.swift <text> <out.png>
import CoreImage
import Foundation

let args = CommandLine.arguments
let filter = CIFilter(name: "CIQRCodeGenerator")!
filter.setValue(Data(args[1].utf8), forKey: "inputMessage")
let code = filter.outputImage!.transformed(by: CGAffineTransform(scaleX: 10, y: 10))
let canvas = code.extent.insetBy(dx: -40, dy: -40)
let image = code.composited(over: CIImage(color: .white).cropped(to: canvas))
try CIContext().writePNGRepresentation(of: image, to: URL(fileURLWithPath: args[2]), format: .RGBA8, colorSpace: CGColorSpaceCreateDeviceRGB())
