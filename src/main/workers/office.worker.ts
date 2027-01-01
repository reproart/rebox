import officeParser from 'officeparser'
import { serve } from './thread'

serve((file: string) => officeParser.parseOfficeAsync(file))
